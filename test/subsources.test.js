// Reservkällor för undertexter (server/subdl.js, server/podnapisi.js, server/subsources.js, server/subfile.js) mot
// låtsade tjänster på 127.0.0.1 (SUBDL_API_URL, SUBDL_DL_URL, PODNAPISI_API_URL, OPENSUBTITLES_API_URL – inga riktiga
// nätanrop): zip-läsaren (en och flera filer, för stor fil, .. i sökvägen, trasigt arkiv), äldre teckenkodning,
// källkedjans ordning och reserverna (ingen träff, kvotpaus, ingen nyckel), att reservträffar aldrig är exakta och köas
// för synk, att spärren per titel/språk/dygn gäller hela kedjan, sökdialogens svar och att Subdl-nyckeln inte läcker.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import zlib from 'node:zlib';
import { tmpDir } from './helpers/tmp.js';

const ROOT = tmpDir('bxtv-subsources-');
process.env.CONFIG_DIR = path.join(ROOT, 'config');
process.env.TRANSCODE_DIR = path.join(ROOT, 'tc');
process.env.OPENSUBTITLES_API_KEY = '';
process.env.SUBDL_API_KEY = '';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

/** Ett zip-arkiv: [{ name, data, store? }] (deflate som standard) */
function zip(files) {
  const locals = [], cds = [];
  let off = 0;
  for (const f of files) {
    const data = Buffer.isBuffer(f.data) ? f.data : Buffer.from(f.data);
    const comp = f.store ? data : zlib.deflateRawSync(data);
    const name = Buffer.from(f.name, 'utf8');
    const crc = f.crc ?? zlib.crc32(data);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x800, 6); lh.writeUInt16LE(f.store ? 0 : 8, 8);
    lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(comp.length, 18); lh.writeUInt32LE(f.size ?? data.length, 22); lh.writeUInt16LE(name.length, 26);
    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0); cd.writeUInt16LE(20, 4); cd.writeUInt16LE(20, 6); cd.writeUInt16LE(0x800, 8); cd.writeUInt16LE(f.store ? 0 : 8, 10);
    cd.writeUInt32LE(crc, 16); cd.writeUInt32LE(comp.length, 20); cd.writeUInt32LE(f.size ?? data.length, 24); cd.writeUInt16LE(name.length, 28); cd.writeUInt32LE(off, 42);
    locals.push(lh, name, comp); cds.push(cd, name);
    off += 30 + name.length + comp.length;
  }
  const cd = Buffer.concat(cds), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16);
  return Buffer.concat([...locals, cd, end]);
}
const SRT = (txt = 'Hej') => `1\n00:00:01,000 --> 00:00:02,000\n${txt}\n\n2\n00:00:03,000 --> 00:00:04,000\nRad två\n`;

// ---------- låtsade tjänster ----------
const calls = [];
const F = { os: {}, osStatus: 200, subdl: {}, subdlStatus: 200, pn: {}, pnStatus: 200, zips: {} };
const fake = http.createServer((q, r) => {
  const u = new URL(q.url, 'http://x');
  calls.push({ path: u.pathname, search: u.search, headers: q.headers });
  const json = (code, o, h = {}) => { r.writeHead(code, { 'content-type': 'application/json', ...h }); r.end(JSON.stringify(o)); };
  if (u.pathname === '/os/subtitles') {
    if (F.osStatus === 429) return json(429, { message: 'You have downloaded your allowed 20 subtitles for 24h' }, { 'retry-after': '7200' });
    const langs = (u.searchParams.get('languages') || '').split(',');
    return json(200, { data: langs.flatMap(l => (F.os[l] || []).map(a => ({ attributes: { language: l, ...a, files: [{ file_id: a.id, file_name: `os${a.id}.srt` }] } }))) });
  }
  if (u.pathname === '/os/download') {
    let b = ''; q.on('data', d => b += d); q.on('end', () => json(200, { link: `http://127.0.0.1:${fake.address().port}/osfile/${JSON.parse(b).file_id}`, remaining: 9 }));
    return;
  }
  if (u.pathname.startsWith('/osfile/')) { r.writeHead(200); return r.end(SRT('Från OpenSubtitles')); }
  if (u.pathname === '/subdl/subtitles') {
    if (F.subdlStatus === 429) return json(429, { status: false, error: 'daily_limit', message: 'Daily Limit' });
    if (F.subdlStatus === 403) return json(403, { status: false, error: 'Invalid api key' });
    const langs = (u.searchParams.get('languages') || '').split(',');
    const subs = langs.flatMap(l => F.subdl[l] || []);
    if (!subs.length) return json(200, { status: false, error: "Can't find subtitle" });
    return json(200, { status: true, results: [{}], subtitles: subs });
  }
  const dlm = /^\/subdl-dl(\/subtitle\/[\w.-]+\.zip)$/.exec(u.pathname);
  if (dlm) {
    if (dlm[1] === '/subtitle/vidare.zip') { r.writeHead(302, { location: `http://127.0.0.1:${fake.address().port}/annan/fil.zip` }); return r.end(); }
    if (F.zips[dlm[1]]) { r.writeHead(200, { 'content-type': 'application/zip' }); return r.end(F.zips[dlm[1]]); }
    return json(404, { error: 'not found' });
  }
  if (u.pathname === '/pn/search/advanced') {
    if (F.pnStatus === 429) return json(429, {}, { 'retry-after': '3600' });
    const langs = u.searchParams.getAll('language');
    return json(200, { page: 1, all_pages: 1, data: langs.flatMap(l => F.pn[l] || []) });
  }
  const pnm = /^\/pn\/([\w-]+)\/download$/.exec(u.pathname);
  if (pnm && F.zips['pn:' + pnm[1]]) { r.writeHead(200, { 'content-type': 'application/zip' }); return r.end(F.zips['pn:' + pnm[1]]); }
  json(404, { message: 'finns inte' });
});
await new Promise(r => fake.listen(0, '127.0.0.1', r));
fake.unref();
const B = `http://127.0.0.1:${fake.address().port}`;
process.env.OPENSUBTITLES_API_URL = B + '/os';
process.env.SUBDL_API_URL = B + '/subdl';
process.env.SUBDL_DL_URL = B + '/subdl-dl';
process.env.PODNAPISI_API_URL = B + '/pn';

const D = await import('../server/db.js');
const SF = await import('../server/subfile.js');
const chain = await import('../server/subsources.js');
const A = await import('../server/autosubs.js');
const backoff = await import('../server/backoff.js');
const LIB = Number(D.run("INSERT INTO libraries(name,type,path) VALUES('Filmer','movie','/m')").lastInsertRowid);
const film = (title, year) => {
  const id = Number(D.run('INSERT INTO items(library_id,kind,title,year,path,added) VALUES(?,?,?,?,?,?)', LIB, 'movie', title, year, '/finns/inte.mkv', 1).lastInsertRowid);
  return D.get('SELECT * FROM items WHERE id=?', id);
};
const reset = () => {
  calls.length = 0; F.os = {}; F.osStatus = 200; F.subdl = {}; F.subdlStatus = 200; F.pn = {}; F.pnStatus = 200;
  for (const s of ['opensubtitles', 'subdl', 'podnapisi']) backoff.reset(s);
  backoff.netReset(); A._reset();
};
const subdlHit = (o) => ({ release_name: 'Film.2020.1080p', name: 'SUBDL::1', lang: 'swedish', language: 'SV', url: '/subtitle/111-222.zip', hi: false, ...o });
const pnHit = (o) => ({ id: 'AbC1', language: 'sv', flags: [], releases: ['Film.2020.DVDRip'], custom_releases: [], stats: { downloads: 50 }, movie: { title: 'Film', year: 2020, type: 'movie', episode_info: {} }, ...o });

// ---------- zip och teckenkodning ----------
test('zip: en fil, flera filer (avsnittet, .srt före .ass), lagrad, för stor, .. i sökvägen, trasigt arkiv, fel CRC', () => {
  assert.equal(SF.unzipSubtitle(zip([{ name: 'Film.srt', data: SRT() }])).data.toString(), SRT());
  assert.equal(SF.unzipSubtitle(zip([{ name: 'Film.srt', data: SRT(), store: true }])).name, 'Film.srt');
  const many = zip([{ name: 'readme.txt', data: 'x' }, { name: '__MACOSX/._Film.srt', data: 'skräp' }, { name: 'Film.ass', data: '[Script Info]\nDialogue: x' },
    { name: 'mapp/Film.srt', data: SRT('liten') }, { name: 'mapp/Film.stor.srt', data: SRT('den större filen') }]);
  const one = SF.unzipSubtitle(many);
  assert.equal(one.ext, 'srt'); assert.match(one.data.toString(), /den större/);
  const season = zip([1, 2, 3].map(e => ({ name: `Serie.S01E0${e}.srt`, data: SRT('avsnitt ' + e) })));
  assert.match(SF.unzipSubtitle(season, { season: 1, episode: 2 }).data.toString(), /avsnitt 2/);
  assert.throws(() => SF.unzipSubtitle(season, { season: 1, episode: 9 }), /Avsnittet finns inte/, 'hellre inget än fel avsnitt');
  assert.match(SF.unzipSubtitle(zip([{ name: 'Serie.1x05.srt', data: SRT('fem') }, { name: 'annat.srt', data: SRT('x') }]), { season: 1, episode: 5 }).data.toString(), /fem/);
  // För stor: uppackad storlek över gränsen (deklarerad) och en zip-bomb som ljuger om storleken
  const big = Buffer.alloc(SF.MAX_FILE + 10, 0x41);
  assert.throws(() => SF.unzipSubtitle(zip([{ name: 'stor.srt', data: big }])), /för stor/);
  assert.throws(() => SF.unzipSubtitle(zip([{ name: 'bomb.srt', data: big, size: 100 }])), /för stor|trasigt/);
  assert.throws(() => SF.unzipSubtitle(zip([{ name: '../../etc/x.srt', data: SRT() }])), /otillåtna sökvägar/);
  assert.throws(() => SF.unzipSubtitle(zip([{ name: '/abs/x.srt', data: SRT() }])), /otillåtna sökvägar/);
  assert.throws(() => SF.unzipSubtitle(zip([{ name: 'a\\..\\x.srt', data: SRT() }])), /otillåtna sökvägar/);
  assert.equal(SF.unzipSubtitle(zip([{ name: '../ond.srt', data: SRT('ond') }, { name: 'bra.srt', data: SRT('bra') }])).name, 'bra.srt', 'den farliga hoppas över');
  assert.throws(() => SF.unzipSubtitle(Buffer.from('<html>inte en zip</html>')), /trasigt/);
  assert.throws(() => SF.unzipSubtitle(zip([{ name: 'a.srt', data: SRT() }]).subarray(0, 40)), /trasigt/);
  assert.throws(() => SF.unzipSubtitle(zip([{ name: 'a.srt', data: SRT(), crc: 1234 }])), /kontrollsumman/);
  assert.throws(() => SF.unzipSubtitle(zip([{ name: 'a.txt', data: 'x' }])), /Ingen undertext/);
  // Avkortad mitt i data
  const z = zip([{ name: 'a.srt', data: SRT().repeat(50) }]);
  const cut = Buffer.concat([z.subarray(0, 60), z.subarray(z.length - 22 - 46 - 5)]);
  assert.throws(() => SF.unzipSubtitle(cut), /trasigt/);
});

test('teckenkodning: UTF-8 (med och utan BOM), UTF-16 och windows-1252/ISO-8859-1 blir rätt text', () => {
  const sv = 'Hallå där – åäö ÅÄÖ é €';
  assert.equal(SF.decodeSubText(Buffer.from(sv)), sv);
  assert.equal(SF.decodeSubText(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(sv)])), sv);
  assert.equal(SF.decodeSubText(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(sv, 'utf16le')])), sv);
  // windows-1252: å=E5 ä=E4 ö=F6 Å=C5 Ä=C4 Ö=D6 é=E9 –=96 €=80
  const cp = Buffer.from([0x48, 0x61, 0x6c, 0x6c, 0xe5, 0x20, 0x64, 0xe4, 0x72, 0x20, 0x96, 0x20, 0xe5, 0xe4, 0xf6, 0x20, 0xc5, 0xc4, 0xd6, 0x20, 0xe9, 0x20, 0x80]);
  assert.equal(SF.decodeSubText(cp), sv);
  // ISO-8859-1 utan typografiska tecken är samma sak
  assert.equal(SF.decodeSubText(Buffer.from('Smörgåsbord', 'latin1')), 'Smörgåsbord');
  assert.ok(SF.looksLikeSub(SRT())); assert.ok(!SF.looksLikeSub('<html><body>Logga in</body></html>'));
});

test('testadresserna godtas bara på den här datorn', () => {
  process.env.X_TEST_URL = 'http://127.0.0.1:9/x/'; assert.equal(SF.baseUrl('X_TEST_URL', 'https://riktig'), 'http://127.0.0.1:9/x');
  process.env.X_TEST_URL = 'http://localhost:9'; assert.equal(SF.baseUrl('X_TEST_URL', 'https://riktig'), 'http://localhost:9');
  process.env.X_TEST_URL = 'https://ond.example/'; assert.equal(SF.baseUrl('X_TEST_URL', 'https://riktig'), 'https://riktig');
  delete process.env.X_TEST_URL; assert.equal(SF.baseUrl('X_TEST_URL', 'https://riktig'), 'https://riktig');
  assert.equal(SF.testOffline('X_TEST_URL'), true, 'i testerna utan låtsad adress: källan är av');
});

// ---------- källorna var för sig ----------
test('Subdl: sökning (tmdb_id, språk med versaler), träffens form, nedladdning med nyckeln bara som rubrik till Subdl, ISO-8859-1', async () => {
  reset();
  const sd = await import('../server/subdl.js');
  assert.equal(sd.enabled(), false, 'utan nyckel: av');
  D.setSetting('subdl_key', 'hemlig-subdl-nyckel');
  assert.equal(sd.enabled(), true);
  const it = { ...film('Film', 2020), tmdb_id: 42 };
  F.subdl = { SV: [subdlHit({ url: '/subtitle/111-222.zip?api_key=hemlig-subdl-nyckel', hi: true })] };
  const res = await sd.search(it, ['sv']);
  const q = new URLSearchParams(calls[0].search);
  assert.equal(q.get('tmdb_id'), '42'); assert.equal(q.get('type'), 'movie'); assert.equal(q.get('languages'), 'SV');
  assert.equal(q.get('api_key'), 'hemlig-subdl-nyckel', 'API:t vill ha nyckeln i adressen');
  assert.equal(res.length, 1);
  assert.deepEqual({ ...res[0] }, { fileId: '/subtitle/111-222.zip', name: 'Film.2020.1080p', lang: 'sv', downloads: 0, hi: true, hashMatch: false, fps: null,
    rating: 0, ai: false, forced: false, pack: false, titleOk: true, source: 'subdl' });
  assert.ok(!JSON.stringify(res).includes('hemlig'), 'nyckeln i svarets adress följer inte med träffen');
  // Nedladdning: zip med en ISO-8859-1-fil → sparas som UTF-8
  F.zips['/subtitle/111-222.zip'] = zip([{ name: 'Film.srt', data: Buffer.from(SRT('Smörgås'), 'latin1') }]);
  calls.length = 0;
  const got = await sd.download(it, '/subtitle/111-222.zip', 'sv');
  assert.equal(got.file, 'sv.subdl-111-222.srt');
  assert.match(fs.readFileSync(path.join(D.SUBS_DIR, String(it.id), got.file), 'utf8'), /Smörgås/);
  assert.equal(calls[0].headers['x-api-key'], 'hemlig-subdl-nyckel');
  assert.ok(!calls[0].search.includes('hemlig'), 'nyckeln inte i nedladdningsadressen');
  // Omdirigering till en annan värd: nyckeln följer inte med
  calls.length = 0;
  await assert.rejects(sd.download(it, '/subtitle/vidare.zip', 'sv'));
  const hop = calls.find(c => c.path === '/annan/fil.zip');
  assert.ok(hop, 'omdirigeringen följdes');
  assert.equal(hop.headers['x-api-key'], 'hemlig-subdl-nyckel', 'samma låtsade värd (samma ursprung) får nyckeln');
  // Ogiltigt id från webbläsaren
  await assert.rejects(sd.download(it, '../../etc/passwd', 'sv'), /Ogiltig/);
  await assert.rejects(sd.download(it, 'https://ond.example/x.zip', 'sv'), /Ogiltig/);
  // "Kan inte hitta" = inga träffar; fel nyckel = keyBad (pausar källan); kvoten slut = rateLimited
  F.subdl = {};
  assert.deepEqual(await sd.search(it, ['sv']), []);
  F.subdlStatus = 403;
  await assert.rejects(sd.search(it, ['sv']), (e) => e.keyBad && !e.message.includes('hemlig'));
  F.subdlStatus = 429;
  await assert.rejects(sd.search(it, ['sv']), (e) => e.rateLimited && /dygnskvoten|Daily/i.test(e.message));
  assert.equal(sd.redact('https://api.subdl.com/x?api_key=hemlig-subdl-nyckel&a=1'), 'https://api.subdl.com/x?api_key=***&a=1');
  D.setSetting('subdl_key', '');
});

test('Subdl: avsnitt – rätt säsong och avsnitt, säsongspaket väljer avsnittet ur arkivet', async () => {
  reset();
  const sd = await import('../server/subdl.js');
  D.setSetting('subdl_key', 'k');
  const show = Number(D.run("INSERT INTO items(library_id,kind,title,added) VALUES(?, 'show', 'Serien', 1)", LIB).lastInsertRowid);
  D.run('UPDATE items SET tmdb_id=77 WHERE id=?', show);
  const ep = D.get('SELECT * FROM items WHERE id=?', Number(D.run("INSERT INTO items(library_id,kind,title,parent_id,season,episode,path,added) VALUES(?, 'episode', 'Avsnitt', ?, 2, 3, '/x.mkv', 1)", LIB, show).lastInsertRowid));
  F.subdl = { SV: [subdlHit({ url: '/subtitle/e1.zip', season: 2, episode: 4 }), subdlHit({ url: '/subtitle/e2.zip', season: 2, episode: 3 }),
    subdlHit({ url: '/subtitle/pack.zip', season: 2, episode: 0, full_season: true }), subdlHit({ url: '/subtitle/s1.zip', season: 1, episode: 3 })] };
  const res = await sd.search(ep, ['sv']);
  const q = new URLSearchParams(calls[0].search);
  assert.equal(q.get('tmdb_id'), '77'); assert.equal(q.get('type'), 'tv'); assert.equal(q.get('season_number'), '2'); assert.equal(q.get('episode_number'), '3');
  assert.deepEqual(res.map(r => r.fileId), ['/subtitle/e2.zip', '/subtitle/pack.zip']);
  assert.equal(res[1].pack, true);
  F.zips['/subtitle/pack.zip'] = zip([1, 2, 3, 4].map(e => ({ name: `Serien.S02E0${e}.srt`, data: SRT('avsnitt ' + e) })));
  const got = await sd.download(ep, '/subtitle/pack.zip', 'sv');
  assert.match(fs.readFileSync(path.join(D.SUBS_DIR, String(ep.id), got.file), 'utf8'), /avsnitt 3/);
  D.setSetting('subdl_key', '');
});

test('Podnapisi: sökning på titel och år, titleOk, flaggor, nedladdning som zip, egen User-Agent', async () => {
  reset();
  const pn = await import('../server/podnapisi.js');
  assert.equal(pn.enabled(), true, 'på som standard');
  const it = film('Film', 2020);
  F.pn = { sv: [pnHit(), pnHit({ id: 'Ann1', movie: { title: 'Helt annan film', year: 2020, type: 'movie' } }), pnHit({ id: 'HI1', flags: ['hearing_impaired'] }), pnHit({ id: 'Old1', movie: { title: 'Film', year: 1960, type: 'movie' } })] };
  const res = await pn.search(it, ['sv']);
  const q = new URLSearchParams(calls[0].search);
  assert.equal(q.get('keywords'), 'Film'); assert.equal(q.get('year'), '2020'); assert.deepEqual(q.getAll('language'), ['sv']); assert.equal(q.get('movie_type'), 'movie');
  assert.equal(calls[0].headers.accept, 'application/json');
  assert.equal(calls[0].headers['user-agent'], 'BraXhn TV', 'ingen personlig uppgift i User-Agent');
  assert.deepEqual(res.map(r => [r.fileId, r.titleOk, r.hi]), [['AbC1', true, false], ['Ann1', false, false], ['HI1', true, true], ['Old1', false, false]]);
  assert.equal(chain.pickBest(res, 'sv').fileId, 'AbC1', 'fel titel/år och hörselskadade väljs inte automatiskt');
  F.zips['pn:AbC1'] = zip([{ name: 'Film.srt', data: SRT('Podnapisi') }]);
  const got = await pn.download(it, 'AbC1', 'sv');
  assert.equal(got.file, 'sv.podnapisi-AbC1.srt');
  assert.equal(calls.at(-1).search, '?container=zip');
  await assert.rejects(pn.download(it, '../x', 'sv'), /Ogiltig/);
  D.setSetting('podnapisi_on', '0');
  assert.equal(pn.enabled(), false, 'administratören stängde av');
  D.delSetting('podnapisi_on');
});

// ---------- kedjan ----------
test('kedjan: OpenSubtitles först; reserven tas när OpenSubtitles saknar språket, har kvotpaus eller saknar nyckel', async () => {
  reset();
  D.setSetting('os_key', 'osnyckel'); D.setSetting('subdl_key', 'k');
  const it = film('Film', 2020);
  F.os = { sv: [{ id: 1, download_count: 5 }] };
  F.subdl = { SV: [subdlHit()], EN: [subdlHit({ language: 'EN', url: '/subtitle/en.zip' })] };
  F.pn = { sv: [pnHit()], en: [pnHit({ language: 'en', id: 'En1' })], de: [pnHit({ language: 'de', id: 'De1' })] };
  // sv från OpenSubtitles, en från Subdl, de från Podnapisi – varje källa frågas en gång för det som saknas
  let r = await chain.find(it, ['sv', 'en', 'de']);
  assert.deepEqual([...r.found].map(([l, f]) => [l, f.source, f.hit.fileId]), [['sv', 'opensubtitles', 1], ['en', 'subdl', '/subtitle/en.zip'], ['de', 'podnapisi', 'De1']]);
  assert.deepEqual(calls.map(c => c.path), ['/os/subtitles', '/subdl/subtitles', '/pn/search/advanced']);
  assert.equal(new URLSearchParams(calls[1].search).get('languages'), 'EN,DE', 'Subdl frågas bara om språken som saknas');
  assert.deepEqual(new URLSearchParams(calls[2].search).getAll('language'), ['de']);
  // Kvotpaus hos OpenSubtitles: pausen sparas, reserven svarar, nästa sökning frågar inte OpenSubtitles
  reset(); F.osStatus = 429; F.subdl = { SV: [subdlHit()] };
  r = await chain.find(it, ['sv']);
  assert.equal(r.found.get('sv').source, 'subdl');
  assert.ok(backoff.waitMs('opensubtitles', { count: false }) >= 7000e3, 'Retry-After styr pausen');
  assert.ok(JSON.parse(D.getSetting('backoff.opensubtitles')).until > Date.now(), 'pausen sparas (överlever en omstart)');
  calls.length = 0;
  r = await chain.find(it, ['sv']);
  assert.deepEqual(calls.map(c => c.path), ['/subdl/subtitles']);
  assert.ok(r.skipped > 0);
  // Ingen OpenSubtitles-nyckel: Subdl direkt; Subdl avstängd: Podnapisi
  reset(); D.setSetting('os_key', ''); F.subdl = { SV: [subdlHit()] }; F.pn = { sv: [pnHit()] };
  r = await chain.find(it, ['sv']);
  assert.equal(r.found.get('sv').source, 'subdl');
  D.setSetting('subdl_on', '0'); calls.length = 0;
  r = await chain.find(it, ['sv']);
  assert.equal(r.found.get('sv').source, 'podnapisi');
  assert.deepEqual(calls.map(c => c.path), ['/pn/search/advanced']);
  D.delSetting('subdl_on');
  // Subdl:s dygnskvot pausar Subdl, Podnapisi tar över
  reset(); F.subdlStatus = 429; F.pn = { sv: [pnHit()] };
  r = await chain.find(it, ['sv']);
  assert.equal(r.found.get('sv').source, 'podnapisi');
  assert.ok(backoff.waitMs('subdl', { count: false }) > 0);
  // Bara exakta träffar: reserverna frågas inte (de ger aldrig en exakt träff)
  reset(); D.setSetting('os_key', 'osnyckel'); F.subdl = { SV: [subdlHit()] };
  r = await chain.find(it, ['sv'], { exact: true });
  assert.equal(r.found.size, 0);
  assert.deepEqual(calls.map(c => c.path), ['/os/subtitles']);
  // Exakt filhash-träff från OpenSubtitles går före allt
  reset(); F.os = { sv: [{ id: 7, moviehash_match: true, download_count: 1 }, { id: 8, download_count: 999 }] };
  assert.equal((await chain.find(it, ['sv'])).found.get('sv').hit.fileId, 7);
  D.setSetting('os_key', ''); D.setSetting('subdl_key', '');
});

test('reservträffar är aldrig exakta, köas för synk och räknas per källa; spärren per titel/språk/dygn gäller hela kedjan', async () => {
  reset();
  D.setSetting('subdl_key', 'k');
  const it = film('Film', 2020);
  // Även om en reserv skulle påstå en filhash-träff räknas den inte som exakt
  F.subdl = { SV: [subdlHit({ url: '/subtitle/sv1.zip' })] };
  F.zips['/subtitle/sv1.zip'] = zip([{ name: 'a.srt', data: SRT() }]);
  const r = await chain.find(it, ['sv']);
  const f = r.found.get('sv');
  const got = await A.fetchHit(it, { ...f.hit, hashMatch: true }, 'sv', 'scan', f.source);
  assert.equal(got.exact, false);
  assert.deepEqual(A.fetchedOf(it.id, got.file), { exact: false, sync: 'queued' }, 'köas för synk (märks "kanske inte synkad" tills den är klar)');
  assert.equal(D.get('SELECT source FROM sub_fetched WHERE item_id=?', it.id).source, 'subdl');
  assert.equal(A.counts().bySource.subdl, 1);
  // Uppspelning: ingen källa har franska – ett försök genom hela kedjan, sedan inget mer samma dygn
  reset(); F.pn = {};
  const it2 = film('Annan', 2021);
  assert.equal(A.enabled(), true, 'Subdl-nyckeln räcker för automatisk hämtning');
  assert.equal(A.request(it2, 'fr'), true);
  for (let i = 0; i < 100 && A.fetching(it2.id).length; i++) await sleep(50);
  assert.deepEqual(calls.map(c => c.path), ['/subdl/subtitles', '/pn/search/advanced'], 'OpenSubtitles saknar nyckel, sedan Subdl och Podnapisi');
  calls.length = 0;
  assert.equal(A.request(it2, 'fr'), false, 'spärrad i ett dygn – för hela kedjan');
  await sleep(100);
  assert.equal(calls.length, 0);
  // Utan nyckel till OpenSubtitles eller Subdl: ingen automatisk hämtning (Podnapisi ensam räcker inte)
  D.setSetting('subdl_key', '');
  assert.equal(A.enabled(), false);
  assert.equal(A.request(film('Tredje', 2022), 'sv'), false);
});

test('sökdialogen: träffar från alla påslagna källor märkta med källan, OpenSubtitles först, pausad källa hoppas över', async () => {
  reset();
  D.setSetting('os_key', 'osnyckel'); D.setSetting('subdl_key', 'hemlig-subdl-nyckel');
  const it = film('Film', 2020);
  F.os = { sv: [{ id: 1, download_count: 5, moviehash_match: true }] };
  F.subdl = { SV: [subdlHit({ url: '/subtitle/111-222.zip?api_key=hemlig-subdl-nyckel' })] };
  F.pn = { sv: [pnHit(), pnHit({ id: 'Ann1', movie: { title: 'Annan', year: 2020, type: 'movie' } })] };
  let res = await chain.searchAll(it, ['sv']);
  assert.deepEqual(res.map(r => [r.source, r.sourceName, r.hashMatch]), [['opensubtitles', 'OpenSubtitles.com', true], ['subdl', 'Subdl', false], ['podnapisi', 'Podnapisi', false], ['podnapisi', 'Podnapisi', false]]);
  for (const r of res) for (const k of ['fileId', 'name', 'lang', 'downloads', 'hi', 'hashMatch']) assert.ok(k in r, `${r.source}: ${k} finns (samma form som förut)`);
  assert.ok(!JSON.stringify(res).includes('hemlig'), 'Subdl-nyckeln skickas aldrig till webbläsaren');
  assert.ok(!res.some(r => 'pack' in r || 'titleOk' in r), 'interna fält skickas inte');
  // Nedladdning via servern med källan
  F.zips['/subtitle/111-222.zip'] = zip([{ name: 'a.srt', data: SRT() }]);
  assert.equal((await chain.download(it, 'subdl', '/subtitle/111-222.zip', 'sv')).file, 'sv.subdl-111-222.srt');
  await assert.rejects(chain.download(it, 'okänd', '1', 'sv'), /Okänd undertextkälla/);
  // OpenSubtitles pausad: de andra visas ändå
  F.osStatus = 429; await chain.searchAll(it, ['sv']); calls.length = 0;
  res = await chain.searchAll(it, ['sv']);
  assert.deepEqual([...new Set(res.map(r => r.source))], ['subdl', 'podnapisi']);
  assert.ok(!calls.some(c => c.path.startsWith('/os/')));
  // Inga källor alls
  D.setSetting('os_key', ''); D.setSetting('subdl_key', ''); D.setSetting('podnapisi_on', '0');
  await assert.rejects(chain.searchAll(it, ['sv']), (e) => e.status === 400 && /Ingen undertextkälla/.test(e.message));
  D.delSetting('podnapisi_on');
});
