// Expo-appens nedladdning för offline: logiken utan telefonens filsystem (apps/expo/src/offlinecore.ts) – kön,
// positioner som väntar på nätet, val av lokal fil, undertexter, skärmtid utan nät och vart appen startar utan nät.
// Det som kräver en telefon (filsystemet, nedladdningen i bakgrunden, flygplansläge) provas inte här.
// Node 22.18+ läser TypeScript utan byggsteg; äldre Node hoppar över testerna.
process.env.TZ = 'Europe/Stockholm'; // som i Dockerfile – sommartid och vintertid provas i svensk tid
import test from 'node:test';
import assert from 'node:assert/strict';

// Saknas modulen eller har den ett fel ska testet falla, inte hoppas över: bara Node utan TypeScript hoppar över
const skip = process.features?.typescript ? false : 'Node utan TypeScript-stöd';
// Lastaren först: offlinecore.ts importerar i18n.ts utan filändelse (som Metro). Texterna provas på svenska här
// (Node säger annars sitt eget språk, ofta en-US); engelskan provas i test/expo-i18n.test.js.
if (!skip) {
  const { register } = await import('node:module');
  register('./helpers/expo-loader.mjs', import.meta.url);
  (await import('../apps/expo/src/i18n.ts')).setLangChoice('sv');
}
const c = skip ? null : await import('../apps/expo/src/offlinecore.ts');

const movie = { id: 7, kind: 'movie', title: 'Filmen', year: 2020, duration: 5400, position: 600 };
const ep = (n, s = 1, id = 100 + n) => ({ id, kind: 'episode', title: 'Avsnitt ' + n, show: 50, showTitle: 'Serien', season: s, episode: n, duration: 1500 });

test('poster: nyckel, mapp per server och profil, film och bok', { skip }, () => {
  assert.equal(c.keyOf('movie', 7), 'v7');
  assert.equal(c.keyOf('episode', 7), 'v7');
  assert.equal(c.keyOf('book', 7), 'b7');
  assert.equal(c.scopeOf('abc123', 4), 'abc123-4');
  assert.equal(c.scopeOf('../x', 4), 'x-4', 'inga konstiga tecken i mappnamnet');
  assert.notEqual(c.scopeOf('abc', 4), c.scopeOf('abc', 5), 'två profiler har var sin mapp');
  assert.equal(c.scopeOfServer('abc-4', 'abc'), true);
  assert.equal(c.scopeOfServer('abcd-4', 'abc'), false, 'en annan server med liknande id');
  const e = c.videoEntry(movie, '480', 1000);
  assert.equal(e.key, 'v7'); assert.equal(e.state, 'queued'); assert.equal(e.q, '480');
  assert.equal(e.files[0].name, 'v7.mp4'); assert.equal(e.position, 600); assert.equal(e.sub, '2020');
  const x = c.videoEntry(ep(3), '720');
  assert.equal(x.kind, 'episode'); assert.deepEqual(x.show, { id: 50, title: 'Serien' }); assert.equal(x.sub, 'Serien · S1 · A3');
  assert.equal(c.videoEntry({ ...movie, watched: true }, '720').position, 0, 'sedd film börjar om');
  const b = c.bookEntry({ id: 9, title: 'Boken', author: 'A', duration: 7200, position: 30, speed: 1.2, chapters: [{ start: 0, title: 'Ett' }], files: [{ id: 1, offset: 0, duration: 3600 }, { id: 2, offset: 3600, duration: 3600 }] });
  assert.equal(b.key, 'b9'); assert.equal(b.files.length, 2); assert.equal(b.files[1].offset, 3600); assert.equal(b.speed, 1.2);
});

const pod = { id: 44, podcast: 5, podcastTitle: 'Podden', title: 'Avsnitt 44', duration: 3000, position: 600, played: false };

test('poddavsnitt: egen nyckel, en ljudfil, lyssnat börjar om, kontrollen mot servern', { skip }, () => {
  assert.equal(c.keyOf('podcast', 7), 'p7');
  assert.notEqual(c.keyOf('podcast', 7), c.keyOf('movie', 7), 'film och poddavsnitt med samma id blandas inte ihop');
  assert.notEqual(c.keyOf('podcast', 7), c.keyOf('book', 7));
  const e = c.podEpisodeEntry(pod, 1000);
  assert.equal(e.key, 'p44'); assert.equal(e.kind, 'podcast'); assert.equal(e.state, 'queued'); assert.equal(e.prep, 100);
  assert.equal(e.sub, 'Podden'); assert.equal(e.author, 'Podden'); assert.equal(e.podcast, 5);
  assert.deepEqual(e.files, [{ name: 'p44.0.audio', size: 0, done: false, id: 44, offset: 0, duration: 3000 }]);
  assert.equal(e.position, 600); assert.equal(e.duration, 3000); assert.equal(e.finished, undefined);
  const heard = c.podEpisodeEntry({ ...pod, played: true }, 1000);
  assert.equal(heard.position, 0); assert.equal(heard.finished, 1000);
  assert.equal(c.startAt(heard), 0);
  assert.equal(c.isVideo(e), false); assert.equal(c.isVideo(c.videoEntry(movie, '480')), true); assert.equal(c.isVideo({ kind: 'book' }), false);
  assert.equal(c.accessPath(e), '/api/podcasts/episodes/44');
  assert.equal(c.accessPath({ kind: 'book', id: 9 }), '/api/audiobooks/book/9');
  assert.equal(c.accessPath({ kind: 'episode', id: 3 }), '/api/items/3');
  // Förloppet: en fil vars storlek kommer med nedladdningen
  assert.equal(c.progressOf({ ...e, state: 'downloading', got: 50, size: 200 }).part, 0.25);
  const done = { ...e, state: 'done', files: [{ ...e.files[0], done: true, size: 10 }] };
  assert.equal(c.localEntry([done], 'podcast', 44), done);
  assert.equal(c.localEntry([done], 'movie', 44), null);
  assert.equal(c.localEntry([{ ...done, state: 'downloading' }], 'podcast', 44), null);
});

test('poddavsnitt: positionen utan nät skickas med at, slutet som lyssnat', { skip }, () => {
  const now = Date.UTC(2026, 10, 30, 8, 0, 0), e = c.podEpisodeEntry(pod);
  const off = c.recordPosition(e, 1234.4, { now });
  assert.deepEqual(off.pending, { pos: 1234, at: now / 1000, dur: 3000 }, 'ingen hastighet för poddar');
  assert.deepEqual(c.progressRequest(off), { path: '/api/podcasts/episodes/44/progress', body: { position: 1234, at: now / 1000 } });
  const end = c.recordPosition(e, 2990, { now, done: true });
  assert.equal(end.position, 0); assert.equal(end.finished, now);
  assert.deepEqual(c.progressRequest(end), { path: '/api/podcasts/episodes/44/progress', body: { position: 3000, at: now / 1000, played: 1 } });
  assert.equal(c.ackSent(end, end.pending, 200).pending, null);
  assert.equal(c.ackSent(end, end.pending, 0).pending, end.pending, 'inget nät: ligger kvar');
  // Lyssnar igen efter slutet: platsen gäller, inte "börja om"
  const again = c.recordPosition(end, 300, { now: now + 1000, sent: true });
  assert.equal(again.finished, undefined); assert.equal(again.position, 300);
  assert.equal(c.spokenStartAt(again, null), 300);
  // Under 45 s kvar är lyssnat, som servern räknar (annars skulle en paus vid slutet börja nästan vid slutet nästa gång)
  const near = c.recordPosition(e, 2970, { now });
  assert.equal(near.position, 0); assert.equal(near.finished, now); assert.equal(near.pending.played, true);
  assert.equal(c.recordPosition(e, 2950, { now }).finished, undefined, '50 s kvar: inte lyssnat');
});

test('nedladdat tal: var det börjar (vald plats, serverns position, telefonens)', { skip }, () => {
  const e = { ...c.podEpisodeEntry(pod), state: 'done' };
  assert.equal(c.spokenStartAt(e, null), 600, 'utan nät: telefonens position');
  assert.equal(c.spokenStartAt(e, { position: 900 }), 900, 'servern svarar: dess position (kan vara från webben)');
  assert.equal(c.spokenStartAt(e, { position: 900, done: true }), 0, 'lyssnat på servern: från början');
  assert.equal(c.spokenStartAt(e, { position: 900 }, 42), 42, 'vald plats går först');
  const waiting = c.recordPosition(e, 1500, { now: Date.now() });
  assert.equal(c.spokenStartAt(waiting, { position: 900 }), 1500, 'en position väntar härifrån: den är nyare än serverns');
  const heard = { ...c.recordPosition(e, 2990, { done: true, sent: true }) };
  assert.equal(c.spokenStartAt(heard, null), 0, 'lyssnat till slut: från början');
});

test('ljudfilens ändelse: efter innehållet, sedan Content-Type, annars mp3', { skip }, () => {
  const B = (...p) => p.flatMap((x) => (typeof x === 'string' ? [...Buffer.from(x, 'latin1')] : [x]));
  assert.equal(c.audioExt(B('ID3', 4, 0, 0)), 'mp3');
  assert.equal(c.audioExt(B(0xff, 0xfb, 0x90, 0x64)), 'mp3', 'MPEG lager 3 utan ID3');
  assert.equal(c.audioExt(B(0xff, 0xf1, 0x50, 0x80)), 'aac', 'ADTS');
  assert.equal(c.audioExt(B(0, 0, 0, 0x20, 'ftypM4A ')), 'm4a');
  assert.equal(c.audioExt(B(0, 0, 0, 0x20, 'ftypM4B ')), 'm4b');
  assert.equal(c.audioExt(B(0, 0, 0, 0x18, 'ftypisom')), 'm4a');
  assert.equal(c.audioExt(B('fLaC', 0, 0, 0, 0x22)), 'flac');
  assert.equal(c.audioExt(B('OggS', 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 'OpusHead')), 'opus');
  assert.equal(c.audioExt(B('OggS', 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 'vorbis')), 'ogg');
  assert.equal(c.audioExt(B('RIFF', 0, 0, 0, 0, 'WAVE')), 'wav');
  assert.equal(c.audioExt(B('xxxx'), 'audio/mp4; charset=binary'), 'm4a', 'okänd början: Content-Type');
  assert.equal(c.audioExt(null, 'audio/x-m4b'), 'm4b');
  assert.equal(c.audioExt(B('ID3', 4), 'audio/mp4'), 'mp3', 'innehållet går före Content-Type');
  assert.equal(c.audioExt(B('xxxx'), 'text/html'), 'mp3', 'säker reserv, som iPhone-appens AudioExt');
  assert.equal(c.audioExt([], null), 'mp3');
  assert.equal(c.audioName('b9.0.audio', 'm4b'), 'b9.0.m4b');
  assert.equal(c.audioName('v7.mp4', 'mp3'), 'v7.mp4', 'bara .audio byter namn');
  assert.equal(c.audioName('b9.0.audio', '../x'), 'b9.0.audio', 'konstig ändelse: inget byte');
  assert.equal(c.renamedFile('p4.0.audio', ['list.json', 'p4.0.m4a', 'p4.jpg', 'p44.0.mp3']), 'p4.0.m4a');
  assert.equal(c.renamedFile('p4.0.audio', ['p44.0.mp3']), null, 'ett annat avsnitt');
  assert.equal(c.renamedFile('v7.mp4', ['v7.mp4']), null);
});

test('slutet som servern räknar: utläst bok, lyssnat poddavsnitt', { skip }, () => {
  const b = c.bookEntry({ id: 9, title: 'B', duration: 7200, files: [{ id: 1, offset: 0, duration: 7200 }] });
  assert.equal(c.nearEnd(b, 7175), true, 'under 30 s kvar');
  assert.equal(c.nearEnd(b, 7160), false);
  const short = { ...b, duration: 1000 };
  assert.equal(c.nearEnd(short, 985), true, '2 % av en kort bok (20 s)');
  assert.equal(c.nearEnd(short, 975), false);
  assert.equal(c.nearEnd(c.videoEntry(movie, '480'), 5399), false, 'filmer avgör spelaren');
  const now = Date.UTC(2026, 10, 30, 8, 0, 0);
  const done = c.recordPosition(b, 7190, { now });
  assert.equal(done.position, 0); assert.equal(done.finished, now); assert.equal(done.pending.pos, 7200, 'hela längden till servern: utläst');
  assert.equal(c.spokenStartAt({ ...done, pending: null }, null), 0, 'utläst: från början nästa gång');
});

test('kvalitet: val efter filmens höjd och uppskattad storlek', { skip }, () => {
  assert.deepEqual(c.qualityOptions(1080, 3600).map((o) => o.q), ['480', '720', '1080', 'orig']);
  assert.deepEqual(c.qualityOptions(720, 3600).map((o) => o.q), ['480', '720', 'orig'], 'inget 1080 för en 720p-film');
  assert.deepEqual(c.qualityOptions(360, 3600).map((o) => o.q), ['480', 'orig']);
  assert.deepEqual(c.qualityOptions(null, 3600).map((o) => o.q), ['480', '720', '1080', 'orig'], 'okänd höjd: allt');
  // 480p: (1200 + 160) kbit/s i en timme ≈ 612 MB
  assert.equal(c.estimateBytes('480', 3600), 612000000);
  assert.ok(c.estimateBytes('480', 3600) < c.estimateBytes('720', 3600));
  assert.equal(c.estimateBytes('orig', 3600), 0, 'okänd storlek för full upplösning');
  assert.equal(c.fmtSize(612000000), '612 MB');
  assert.equal(c.fmtSize(1.234e9), '1,2 GB');
  assert.equal(c.fmtSize(12.4e9), '12 GB');
  assert.equal(c.fmtSize(0), '0 MB');
});

test('kön: ordning, paus, fortsätt och omstart av appen', { skip }, () => {
  const a = { ...c.videoEntry(movie, '480', 3), state: 'downloading' };
  const b = c.videoEntry(ep(1), '480', 1);
  const d = { ...c.videoEntry(ep(2), '480', 2), state: 'done' };
  const p = { ...c.videoEntry(ep(3), '480', 0), state: 'paused' };
  assert.deepEqual(c.todo([a, b, d, p]).map((e) => e.key), ['v101', 'v7'], 'äldst först, klara och pausade väntar inte');
  assert.equal(c.pauseEntry(a).state, 'paused');
  assert.equal(c.pauseEntry(d).state, 'done', 'en klar nedladdning pausas inte');
  assert.equal(c.resumeEntry(p).state, 'queued');
  const err = c.resumeEntry({ ...b, state: 'error', error: 'fel' });
  assert.equal(err.state, 'queued'); assert.equal(err.error, null);
  assert.equal(c.afterRestart(a).state, 'queued', 'pågick när appen stängdes: köas igen');
  assert.equal(c.afterRestart({ ...a, state: 'preparing' }).state, 'queued');
  assert.equal(c.afterRestart(p).state, 'paused');
  assert.match(c.progressOf({ ...a, got: 300e6, size: 1.2e9 }).text, /300 MB av 1,2 GB/);
  assert.equal(c.progressOf({ ...a, got: 300e6, size: 1.2e9 }).part, 0.25);
  assert.match(c.progressOf({ ...a, state: 'preparing', prep: 40 }).text, /förbereder filen 40 %/);
  assert.match(c.progressOf({ ...p, got: 5e6, size: 1e7 }).text, /^Pausad/);
  assert.equal(c.usedBytes([{ ...d, size: 5e8 }, { ...a, got: 1e8 }]), 6e8);
});

test('avbruten nedladdning: fortsätt på Android, sparat läge på iPhone, börja om när filen är ny', { skip }, () => {
  assert.deepEqual(c.resumePlan({ os: 'android', partial: 1000, expect: 5000, size: 5000 }), { how: 'offset', offset: 1000 });
  assert.deepEqual(c.resumePlan({ os: 'android', partial: 0, size: 5000 }), { how: 'fresh' });
  assert.deepEqual(c.resumePlan({ os: 'android', partial: 1000, expect: 5000, size: 6000 }), { how: 'fresh' }, 'servern har gjort om filen');
  assert.deepEqual(c.resumePlan({ os: 'android', partial: 5000, size: 5000 }), { how: 'fresh' }, 'en fil som redan är hel men inte markerad');
  assert.deepEqual(c.resumePlan({ os: 'ios', partial: 1000, saved: { url: 'u', fileUri: 'f', isDirectory: false, resumeData: 'abc' } }), { how: 'saved' });
  assert.deepEqual(c.resumePlan({ os: 'ios', partial: 1000 }), { how: 'fresh' }, 'iPhone utan sparat läge');
  assert.equal(c.httpStatusOf('HTTP 403'), 403);
  assert.equal(c.httpStatusOf('UnableToDownloadException: server returned HTTP 401'), 401);
  assert.equal(c.httpStatusOf('response has status 404'), 404);
  assert.equal(c.httpStatusOf('Unable to resolve host "tv.example.com"'), 0, 'inget nät');
  assert.equal(c.httpStatusOf('The Internet connection appears to be offline.'), 0);
});

test('hemadressen: används först för nedladdningen när den är bekräftad, annars den sparade', { skip }, () => {
  assert.deepEqual(c.downloadBases('https://tv.example.com', 'http://192.168.1.10:8420'), ['http://192.168.1.10:8420', 'https://tv.example.com']);
  assert.deepEqual(c.downloadBases('https://tv.example.com', 'https://tv.example.com'), ['https://tv.example.com'], 'inte hemma: bara den sparade');
  assert.equal(c.joinUrl('http://192.168.1.10:8420/', '/api/stream/7/offline-file?q=480&t=x'), 'http://192.168.1.10:8420/api/stream/7/offline-file?q=480&t=x');
  assert.equal(c.joinUrl('http://a', 'https://b/c'), 'https://b/c');
});

test('positioner utan nät: sparas lokalt, skickas med at och tas bort när servern svarat', { skip }, () => {
  const e = c.videoEntry(movie, '480');
  const now = Date.UTC(2026, 10, 26, 12, 0, 0);
  const off = c.recordPosition(e, 1234.4, { now });
  assert.equal(off.position, 1234);
  assert.deepEqual(off.pending, { pos: 1234, at: now / 1000, dur: 5400 });
  assert.deepEqual(c.progressRequest(off), { path: '/api/items/7/progress', body: { position: 1234, at: now / 1000, duration: 5400 } });
  assert.equal(c.pendingCount([off, e]), 1);
  // Nätet tillbaka: 200 tar bort den; inget svar (0) eller 500 behåller den
  assert.equal(c.ackSent(off, off.pending, 200).pending, null);
  assert.equal(c.ackSent(off, off.pending, 0).pending, off.pending);
  assert.equal(c.ackSent(off, off.pending, 500).pending, off.pending);
  assert.equal(c.ackSent(off, off.pending, 404).pending, null, 'titeln finns inte längre: släpp den');
  // En ny position sparades medan den gamla skickades: den nya ligger kvar
  const newer = c.recordPosition(off, 1300, { now: now + 10000 });
  assert.equal(c.ackSent(newer, off.pending, 200).pending.pos, 1300);
  // Servern fick positionen direkt (nätet fanns): inget väntar
  assert.equal(c.recordPosition(off, 1400, { now, sent: true }).pending, null);
  // Slutet: positionen 0 lokalt, hela längden till servern (sedd)
  const done = c.recordPosition(e, 5399, { now, done: true });
  assert.equal(done.position, 0); assert.equal(done.pending.pos, 5400); assert.equal(done.finished, now);
  // Boken: hastigheten följer med
  const b = c.bookEntry({ id: 9, title: 'B', duration: 100, speed: 1.5, files: [{ id: 1, offset: 0, duration: 100 }] });
  assert.deepEqual(c.progressRequest(c.recordPosition(b, 50, { now })), { path: '/api/audiobooks/book/9/progress', body: { position: 50, speed: 1.5, at: now / 1000 } });
  assert.equal(c.progressRequest(e), null);
});

test('lokal fil: bara klara poster, bokens fil efter position, nästa nedladdade avsnitt', { skip }, () => {
  const done = { ...c.videoEntry(movie, '480'), state: 'done', files: [{ name: 'v7.mp4', size: 10, done: true }] };
  assert.equal(c.localEntry([done], 'movie', 7), done);
  assert.equal(c.localEntry([{ ...done, state: 'paused' }], 'movie', 7), null, 'en påbörjad fil spelas inte');
  assert.equal(c.localEntry([{ ...done, files: [{ name: 'x', size: 0, done: false }] }], 'movie', 7), null);
  assert.equal(c.localEntry([done], 'book', 7), null, 'bok och film med samma id blandas inte ihop');
  const files = [{ offset: 0 }, { offset: 3600 }, { offset: 7200 }];
  assert.deepEqual(c.bookFileAt(files, 0), { index: 0, at: 0 });
  assert.deepEqual(c.bookFileAt(files, 3700), { index: 1, at: 100 });
  assert.deepEqual(c.bookFileAt(files, 9000), { index: 2, at: 1800 });
  const e = (n, s, state = 'done') => ({ ...c.videoEntry(ep(n, s), '480'), state });
  const list = [e(3, 1), e(1, 2), e(2, 1), e(4, 1, 'paused'), { ...e(5, 1), show: { id: 99, title: 'Annan' } }];
  assert.equal(c.nextLocalEpisode(list, list[2]).key, list[0].key, 'S1A2 → S1A3');
  assert.equal(c.nextLocalEpisode(list, list[0]).key, list[1].key, 'S1A3 → S2A1 (A4 är inte klar, A5 är en annan serie)');
  assert.equal(c.nextLocalEpisode(list, list[1]), null);
  assert.equal(c.startAt({ ...done, position: 60, duration: 5400 }), 0, 'under två minuter: från början');
  assert.equal(c.startAt({ ...done, position: 600, duration: 5400 }), 600);
});

test('undertexter: WebVTT läses och rätt rad visas', { skip }, () => {
  const vtt = 'WEBVTT\n\n1\n00:00:01.000 --> 00:00:03.500 align:center\n<i>Hej</i> &amp; välkommen\n\n00:01:02,000 --> 00:01:04.000\nRad ett\nRad två\n\nNOTE kommentar\n\n01:00:00.000 --> 01:00:01.000\nSist\n';
  const cues = c.parseVtt(vtt);
  assert.equal(cues.length, 3);
  assert.deepEqual(cues[0], { start: 1, end: 3.5, text: 'Hej & välkommen' });
  assert.equal(cues[1].start, 62);
  assert.equal(cues[2].start, 3600);
  assert.equal(c.cueAt(cues, 0.5), '');
  assert.equal(c.cueAt(cues, 2), 'Hej & välkommen');
  assert.equal(c.cueAt(cues, 3.5), '', 'slutet räknas inte');
  assert.equal(c.cueAt(cues, 63), 'Rad ett\nRad två');
  assert.equal(c.cueAt(cues, 3600.5), 'Sist');
  assert.deepEqual(c.parseVtt(''), []);
  assert.deepEqual(c.parseVtt('nonsens\n\n12 --> 13\n'), []);
});

test('skärmtid utan nät: tid kvar, klockslag, ny dag och ljud', { skip }, () => {
  const at = (h, m = 0, day = 26) => new Date(2026, 10, day, h, m, 0);
  const st = { limited: true, day: '2026-11-26', daily: 60, used: 1800, extra: 0, remaining: 1800, from: '07:00', until: '19:00', audio: false, allowed: true };
  assert.deepEqual(c.screenGate(null, at(12)), { allowed: true, left: null, message: '' }, 'ingen status: ingen gräns');
  assert.equal(c.screenGate(c.freshScreen({ limited: false }), at(12)).allowed, true);
  let cache = c.freshScreen(st, at(12).getTime());
  assert.deepEqual(c.screenGate(cache, at(12)), { allowed: true, left: 1800, message: '' });
  // 20 minuter offline (räknas i högst 45 s per gång), med 30 s mellan livstecknen
  const tick = (i) => new Date(at(12).getTime() + i * 30000);
  for (let i = 1; i <= 40; i++) cache = c.addOfflineTime(cache, tick(i), 30);
  assert.equal(c.offlineSeconds(cache, at(12)), 1200);
  assert.equal(cache.plays.length, 1, 'en uppspelning: en post som växer');
  assert.equal(c.offlineSeconds(c.addOfflineTime(cache, tick(60), 600), at(12)), 1245, 'ett långt glapp räknas som högst 45 s');
  assert.equal(c.screenGate(cache, tick(40)).left, 600);
  for (let i = 41; i <= 60; i++) cache = c.addOfflineTime(cache, tick(i), 30);
  const out = c.screenGate(cache, tick(60));
  assert.equal(out.allowed, false); assert.match(out.message, /Tiden är slut för i dag/);
  // Klockslag: före 07 och efter 19 nej; nära 19 begränsar klockan tiden kvar
  const fresh = c.freshScreen(st);
  assert.equal(c.screenGate(fresh, at(6, 30)).allowed, false);
  assert.match(c.screenGate(fresh, at(19, 5)).message, /mellan 07:00 och 19:00/);
  assert.equal(c.screenGate(fresh, at(18, 50)).left, 600);
  // Ny dag utan kontakt: samma dagliga gräns, tiden från början, extra tid gäller inte
  const ex = c.freshScreen({ ...st, remaining: 0, extra: 30, until: '19:30', allowed: false, reason: 'limit' });
  assert.equal(c.screenGate(ex, at(12)).allowed, false, 'samma dag: slut');
  assert.deepEqual(c.screenGate(ex, at(12, 0, 27)), { allowed: true, left: 3600, message: '' }, 'nästa dag: en ny timme');
  assert.match(c.screenGate(ex, at(19, 10, 27)).message, /mellan 07:00 och 19:00/, 'nästa dag: ingen extra tid på kvällen');
  // Tid som räknats offline i går påverkar inte i dag
  const y = c.addOfflineTime(c.freshScreen(st), at(12), 40);
  assert.equal(c.screenGate(y, at(12)).left, 1760);
  assert.equal(c.screenGate(y, at(12, 0, 27)).left, 3600);
  // Ljudböcker räknas bara när regeln gäller ljud
  const zero = c.freshScreen({ ...st, remaining: 0 });
  assert.equal(c.screenGate(zero, at(12), true).allowed, true);
  assert.equal(c.screenGate(c.freshScreen({ ...st, remaining: 0, audio: true }), at(12), true).allowed, false);
  // Fönster över midnatt (20:00–02:00)
  const night = c.freshScreen({ ...st, from: '20:00', until: '02:00', remaining: null, daily: null });
  assert.equal(c.screenGate(night, at(23)).allowed, true);
  assert.equal(c.screenGate(night, at(1)).allowed, true);
  assert.equal(c.screenGate(night, at(12)).allowed, false);
  assert.equal(c.screenGate(night, at(1, 30)).left, 1800);
});

// Felet: en ny veckodag utan nät fick gårdagens regel (fredagens 30 min 19–20 stoppade lördag 10:00). Servern skickar
// veckans regler (week, index 0 = söndag) och screenGate tar dagens – samma fall som webbens gate
// (test/screentime-nedladdning.test.js). Standard 60 min; fredag 30 min 19–20; lördag 120 min till 21; söndag 20 min 07–19.
const WEEK = [{ daily: 20, from: '07:00', until: '19:00' }, { daily: 60, from: null, until: null }, { daily: 60, from: null, until: null },
  { daily: 60, from: null, until: null }, { daily: 60, from: null, until: null }, { daily: 30, from: '19:00', until: '20:00' }, { daily: 120, from: null, until: '21:00' }];
const dayStatus = (day, wd, extra = 0) => ({ limited: true, day, daily: WEEK[wd].daily, used: 0, extra, remaining: (WEEK[wd].daily + extra) * 60,
  from: WEEK[wd].from, until: WEEK[wd].until, audio: false, allowed: true, week: WEEK });
test('skärmtid utan nät: en ny veckodag följer den dagens regel (fredag → lördag, söndag → måndag, midnatt)', { skip }, () => {
  const at = (day, h, m = 0, s = 0) => new Date(2026, 10, day, h, m, s); // 27 = fredag … 30 = måndag
  const fri = c.freshScreen(dayStatus('2026-11-27', 5));
  assert.deepEqual(c.screenGate(fri, at(28, 10)), { allowed: true, left: 7200, message: '' }, 'lördag 10: lördagens regel');
  assert.equal(c.screenGate(fri, at(28, 19, 30)).left, 5400, 'lördag 19:30: fram till 21:00');
  assert.match(c.screenGate(fri, at(28, 21, 30)).message, /fram till 21:00/);
  // Midnatt: fredagens tid slut 23:59:59, lördagen börjar 00:00:00
  const spent = c.freshScreen({ ...dayStatus('2026-11-27', 5), remaining: 0, allowed: false });
  assert.equal(c.screenGate(spent, at(27, 23, 59, 59)).allowed, false);
  assert.deepEqual(c.screenGate(spent, at(28, 0, 0, 0)), { allowed: true, left: 7200, message: '' });
  // Söndag strängare än lördag; söndag → måndag standardvärdena; flera dagar (nästa fredag)
  const sat = c.freshScreen(dayStatus('2026-11-28', 6));
  assert.match(c.screenGate(sat, at(29, 19, 30)).message, /mellan 07:00 och 19:00/);
  assert.equal(c.screenGate(sat, at(29, 12)).left, 1200);
  const sun = c.freshScreen(dayStatus('2026-11-29', 0));
  assert.equal(c.screenGate(sun, at(30, 12)).left, 3600);
  assert.equal(c.screenGate(sun, at(30, 20)).allowed, true);
  assert.equal(c.screenGate(sun, new Date(2026, 11, 4, 19, 30)).left, 1800);
  // Extra tid gäller bara statusens dag; tid spelad här räknas av från dagens gräns
  const ex = c.freshScreen({ ...dayStatus('2026-11-27', 5, 30), until: '20:30' });
  assert.equal(c.screenGate(ex, at(27, 20, 10)).left, 1200);
  assert.equal(c.screenGate(c.addOfflineTime(fri, at(28, 10), 40), at(28, 10)).left, 7160);
  // Äldre server utan week (eller trasig): som förut
  const { week, ...old } = dayStatus('2026-11-27', 5);
  assert.equal(c.screenGate(c.freshScreen(old), at(28, 10)).allowed, false);
  assert.equal(c.screenGate(c.freshScreen({ ...old, week: [1] }), at(28, 10)).allowed, false);
  // En gammal sparad cache (list.json) läses med week
  assert.equal(c.screenGate(c.readScreen(JSON.parse(JSON.stringify(fri))), at(28, 10)).left, 7200);
});

test('skärmtid utan nät: veckodagens regel när sommartiden börjar (29 mars) och slutar (25 oktober 2026)', { skip }, () => {
  for (const [mon, satDay] of [[2, 28], [9, 24]]) {
    const sat = c.freshScreen(dayStatus(`2026-${String(mon + 1).padStart(2, '0')}-${satDay}`, 6));
    const sun = (h, m = 0) => new Date(2026, mon, satDay + 1, h, m);
    assert.equal(sun(12).getDay(), 0);
    assert.equal(c.screenGate(sat, sun(1, 30)).allowed, false, 'efter midnatt: söndagens 07–19');
    assert.equal(c.screenGate(sat, sun(12)).left, 1200);
    assert.equal(c.screenGate(sat, sun(20)).allowed, false, 'inte lördagens 21:00');
    // En post från lördag kväll över midnatt: bara söndagens del räknas
    const p = c.addOfflineTime(sat, new Date(sun(0).getTime() + 20e3), 40);
    assert.equal(c.screenGate(p, sun(12)).left, 1180);
  }
});

test('skärmtid utan nät: en post per uppspelning, ny efter paus och varje timme, delad vid midnatt', { skip }, () => {
  const T = (h, m = 0, s = 0, day = 26) => new Date(2026, 10, day, h, m, s);
  const sec = (d) => Math.round(d.getTime() / 1000);
  const st = { limited: true, day: '2026-11-26', daily: 600, remaining: 36000, used: 0, extra: 0, from: null, until: null, audio: true };
  let k = c.freshScreen(st, T(9).getTime());
  k = c.addOfflineTime(k, T(10, 0, 30), 30, false, 'a');
  k = c.addOfflineTime(k, T(10, 1), 30, false, 'nej');
  assert.deepEqual(k.plays, [{ id: 'a', at: sec(T(10)), seconds: 60, audio: false }], 'posten växer, id:t står kvar');
  // Paus i fem minuter: en ny post (tiden mellan räknas inte)
  k = c.addOfflineTime(k, T(10, 6, 30), 30, false, 'b');
  assert.deepEqual(k.plays.map((p) => [p.id, p.at, p.seconds]), [['a', sec(T(10)), 60], ['b', sec(T(10, 6)), 30]]);
  // Ljudbok direkt efter: en egen post (audio)
  k = c.addOfflineTime(k, T(10, 7), 30, true, 'c');
  assert.equal(k.plays.at(-1).audio, true); assert.equal(k.plays.length, 3);
  // Lång uppspelning: en ny post efter en timme
  let h = c.freshScreen(st);
  for (let i = 1; i <= 140; i++) h = c.addOfflineTime(h, new Date(T(12).getTime() + i * 30000), 30);
  assert.deepEqual(h.plays.map((p) => p.seconds), [3600, 600]);
  assert.equal(h.plays[1].at, h.plays[0].at + 3600, 'nästa post börjar där förra slutade');
  assert.notEqual(h.plays[0].id, h.plays[1].id);
  // Över midnatt: 23:50–00:10 räknas tio minuter var dag
  let n = c.freshScreen(st);
  for (let i = 1; i <= 40; i++) n = c.addOfflineTime(n, new Date(T(23, 50).getTime() + i * 30000), 30);
  assert.equal(n.plays.length, 1);
  assert.equal(c.offlineSeconds(n, T(23, 55)), 600);
  assert.equal(c.offlineSeconds(n, T(8, 0, 0, 27)), 600);
  // Profil utan skärmtid: inget räknas; ljud räknas inte när regeln inte gäller ljud; okänd status: räknas ändå
  assert.equal(c.addOfflineTime(c.freshScreen({ limited: false }), T(12), 30).plays.length, 0);
  assert.equal(c.addOfflineTime(c.freshScreen({ ...st, audio: false }), T(12), 30, true).plays.length, 0);
  const u = c.addOfflineTime(null, T(12), 30);
  assert.equal(u.status, null); assert.equal(u.plays[0].seconds, 30);
  assert.equal(c.screenGate(u, T(12)).allowed, true, 'utan status ingen gräns');
  // Sommartid (29 mars 2026): 01:59:30–03:00:30 enligt klockan är en verklig minut
  let s = c.freshScreen(st);
  s = c.addOfflineTime(s, new Date(2026, 2, 29, 1, 59, 30), 30, false, 's');
  s = c.addOfflineTime(s, new Date(2026, 2, 29, 3, 0, 0), 30);
  assert.deepEqual(s.plays.map((p) => p.seconds), [60], 'samma post över klockans hopp');
  // Vintertid (25 oktober 2026): 02:59:30 sommartid → 02:00 vintertid är 30 verkliga sekunder
  let w = c.freshScreen(st);
  const w1 = new Date(2026, 9, 25, 0, 59, 30).getTime() + 2 * 3600e3; // 02:59:30 sommartid
  w = c.addOfflineTime(w, new Date(w1), 30);
  w = c.addOfflineTime(w, new Date(w1 + 30000), 30);
  assert.equal(new Date(w1 + 30000).getHours(), 2, 'klockan har gått tillbaka');
  assert.deepEqual(w.plays.map((p) => p.seconds), [60]);
  // Poster äldre än 60 dagar sparas inte (servern tar inte emot dem)
  const old = { status: st, at: 0, plays: [{ id: 'gl', at: sec(T(12, 0, 0, 1)) - 70 * 86400, seconds: 60, audio: false }] };
  assert.deepEqual(c.addOfflineTime(old, T(12), 30, false, 'ny').plays.map((p) => p.id), ['ny']);
});

test('skärmtid utan nät: inlämningen, svaret och en post som växer under tiden', { skip }, () => {
  const T = (h, m = 0, s = 0) => new Date(2026, 10, 26, h, m, s);
  const st = { limited: true, day: '2026-11-26', daily: 60, remaining: 1800, used: 1800, extra: 0, from: null, until: null, audio: false };
  assert.equal(c.offlineRequest(null, 'x'), null);
  assert.equal(c.offlineRequest(c.freshScreen(st), 'x'), null, 'inget att lämna in');
  let k = c.freshScreen(st);
  k = c.addOfflineTime(k, T(10, 0, 30), 30, false, 'a');
  k = c.addOfflineTime(k, T(11, 0, 30), 30, false, 'b');
  const req = c.offlineRequest(k, 'tel-1');
  assert.deepEqual(req, { path: '/api/screentime/offline', body: { device: 'tel-1', entries: [
    { id: 'a', at: Math.round(T(10).getTime() / 1000), seconds: 30, audio: false },
    { id: 'b', at: Math.round(T(11).getTime() / 1000), seconds: 30, audio: false }] } });
  const sent = req.body.entries.map((p) => ({ id: p.id, seconds: p.seconds }));
  // Medan svaret dröjer spelar b vidare
  k = c.addOfflineTime(k, T(11, 1), 30);
  assert.equal(c.screenGate(k, T(11, 1)).left, 1800 - 90);
  const fresh = { ...st, used: 1860, remaining: 1740 };
  const a = c.ackOffline(k, sent, { added: 60, done: ['a', 'b'], stop: false, screenTime: fresh }, T(11, 1).getTime());
  assert.deepEqual(a.plays.map((p) => [p.id, p.seconds, p.sent]), [['b', 60, 30]], 'a borta, b kvar med det servern har');
  assert.equal(c.offlineSeconds(a, T(11, 1)), 30, 'bara det nya räknas av från statusen');
  assert.equal(c.screenGate(a, T(11, 1)).left, 1740 - 30);
  assert.equal(c.offlineRequest(a, 'tel-1').body.entries[0].seconds, 60, 'hela posten skickas igen (servern räknar bara det nya)');
  // Posten fortsätter växa efter svaret
  const g = c.addOfflineTime(a, T(11, 1, 30), 30);
  assert.equal(g.plays[0].seconds, 90); assert.equal(c.offlineSeconds(g, T(11, 2)), 60);
  // Id som inte skickades rörs inte; ett done med okänt id gör inget
  assert.equal(c.ackOffline(k, [{ id: 'a', seconds: 30 }], { done: ['a', 'zz'] }).plays.map((p) => p.id).join(), 'b');
  // Bara 200 åt gången; resten står kvar och skickas nästa gång
  let many = c.freshScreen(st);
  for (let i = 0; i < 230; i++) many = c.addOfflineTime(many, new Date(T(1).getTime() + i * 60000), 30, false, 'p' + i);
  const r2 = c.offlineRequest(many, 'x');
  assert.equal(r2.body.entries.length, 200);
  const left = c.ackOffline(many, r2.body.entries, { done: r2.body.entries.map((p) => p.id), screenTime: st });
  assert.equal(left.plays.length, 30); assert.equal(left.plays[0].id, 'p200');
  // screenTime null = profilen har ingen skärmtid längre; saknas = statusen står kvar
  assert.deepEqual(c.ackOffline(k, sent, { done: [], screenTime: null }).status, { limited: false });
  assert.equal(c.ackOffline(k, sent, { done: [] }).status, st);
  assert.equal(c.ackOffline(k, sent, null), k, 'inget svar: inget ändras');
  // Ny status från servern (GET /api/screentime) tar inte bort posterna som inte lämnats in
  const f = c.freshScreen({ ...st, remaining: 1000 }, T(12).getTime(), k);
  assert.equal(f.plays.length, 2); assert.equal(c.screenGate(f, T(12)).left, 1000 - 90);
});

test('skärmtid utan nät: den gamla sparade summan flyttas till en post, skräp tål', { skip }, () => {
  const st = { limited: true, day: '2026-11-26', daily: 60, remaining: 1800, used: 1800, extra: 0, from: null, until: null, audio: false };
  const m = c.readScreen({ status: st, at: 5, off: { day: '2026-11-26', seconds: 600 } });
  assert.deepEqual(m.plays, [{ id: 'gammal-2026-11-26', at: new Date(2026, 10, 26).getTime() / 1000, seconds: 600, audio: false }]);
  assert.equal(m.status, st); assert.equal(m.at, 5);
  assert.equal(c.screenGate(m, new Date(2026, 10, 26, 12)).left, 1200, 'räknas fortfarande av samma dag');
  assert.equal(c.screenGate(m, new Date(2026, 10, 27, 12)).left, 3600, 'inte nästa dag');
  assert.equal(c.offlineRequest(m, 'x').body.entries[0].id, 'gammal-2026-11-26', 'lämnas in');
  // Sparat igen och läst igen: ingen dubbelpost
  const again = c.readScreen({ ...JSON.parse(JSON.stringify(m)), off: { day: '2026-11-26', seconds: 600 } });
  assert.equal(again.plays.length, 1);
  assert.deepEqual(c.readScreen(JSON.parse(JSON.stringify(m))), m, 'samma efter JSON');
  assert.equal(c.readScreen({ status: st, off: null }).plays.length, 0);
  assert.equal(c.readScreen({ status: st, off: { day: 'nonsens', seconds: 5 } }).plays.length, 0);
  assert.equal(c.readScreen({ status: st, off: { day: '2026-11-26', seconds: -5 } }).plays.length, 0);
  assert.equal(c.readScreen(null), null); assert.equal(c.readScreen('x'), null); assert.equal(c.readScreen({}), null);
  assert.deepEqual(c.readScreen({ plays: [null, { id: 1 }, { id: 'ok', at: 10, seconds: 5, audio: 1, sent: 'x' }] }).plays, [{ id: 'ok', at: 10, seconds: 5, audio: true }]);
});

test('start utan nät och kontrollen mot servern', { skip }, () => {
  assert.equal(c.startView({ reachable: false, downloads: 2 }), 'Downloads');
  assert.equal(c.startView({ reachable: false, downloads: 0 }), 'Main', 'inget nedladdat: startsidan med felet och Försök igen');
  assert.equal(c.startView({ reachable: true, downloads: 2 }), 'Main');
  assert.equal(c.accessVerdict(403), 'remove', 'profilen får inte se titeln längre');
  assert.equal(c.accessVerdict(404), 'remove');
  assert.equal(c.accessVerdict(0), 'keep', 'inget nät: behåll');
  assert.equal(c.accessVerdict(500), 'keep');
  assert.equal(c.accessVerdict(200), 'keep');
});

// ---------- offline.ts med låtsat filsystem och server (test/helpers/expo-loader.mjs, expo-fakes.mjs) ----------
// Kön mot serverns /api/items/:id/offline, nedladdningen (hemadressen först, fortsätt efter paus och avbrott),
// undertexter, positioner som väntar, kontrollen när servern svarar, utloggning. Telefonens riktiga filsystem och
// DownloadTask provas inte här.
let off = null, F = null;
if (!skip) {
  F = await import('./helpers/expo-fakes.mjs');
  off = await import('../apps/expo/src/offline.ts');
  off.timing.wait = 5; off.timing.retry = 40; off.timing.save = 1;
}
const until = async (fn, what = 'villkoret', ms = 3000) => {
  const t0 = Date.now();
  for (;;) { const v = fn(); if (v) return v; if (Date.now() - t0 > ms) throw new Error('väntade förgäves på ' + what); await new Promise((r) => setTimeout(r, 3)); }
};
const HOME = 'http://192.168.1.10:8420', SAVED = 'https://tv.example.com';
const lastTask = (name) => [...F.fsState.tasks].reverse().find((t) => t.file.name === name && t.state === 'active');
const entry = (key) => off.getList().find((e) => e.key === key);
/** Låtsasservern: serverns svar per titel (status för /offline) och övriga sökvägar */
const server = { st: {}, items: {}, books: {}, pods: {} };
function routes(path, o) {
  let m;
  if ((m = /^\/api\/items\/(\d+)\/offline/.exec(path))) {
    const id = +m[1];
    if (o.method === 'DELETE') return { ok: true };
    const s = server.st[id];
    if (s instanceof Error) throw s;
    return typeof s === 'function' ? s(o) : s || { status: 'none' };
  }
  if ((m = /^\/api\/audiobooks\/book\/(\d+)\/offline/.exec(path))) return server.books[+m[1]];
  if ((m = /^\/api\/podcasts\/episodes\/(\d+)\/play$/.exec(path))) { const r = server.pods[+m[1]]; if (r instanceof Error) throw r; return typeof r === 'function' ? r() : r; }
  if ((m = /^\/api\/podcasts\/episodes\/(\d+)$/.exec(path))) { const r = server.items[path]; if (r instanceof Error) throw r; return r || {}; }
  if ((m = /^\/api\/(items|audiobooks\/book)\/(\d+)$/.exec(path))) { const r = server.items[path]; if (r instanceof Error) throw r; return r || {}; }
  if (path === '/api/screentime') return { limited: false };
  if (path === '/api/screentime/offline') { if (server.offline instanceof Error) throw server.offline; return server.offline ? server.offline(o) : { added: 0, done: [], stop: false, screenTime: null }; }
  if (/\/progress$/.test(path)) { if (server.progress instanceof Error) throw server.progress; return { watched: false }; }
  throw new Error('okänd sökväg ' + path);
}
const ready = (id, extra = {}) => ({ status: 'ready', size: 1000, url: `/api/stream/${id}/offline-file?q=480&t=tok${id}`, ...extra });

test('offline.ts: film med servern som förbereder filen, hemadressen först, undertext och omslag', { skip }, async () => {
  F.fsState.reset(); globalThis.__os = 'android';
  F.fsState.api = async (p, o) => routes(p, o);
  F.fsState.net = async (url) => (url.includes('/subs/') ? 'WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nHej\n' : 'jpg');
  F.session.saved = SAVED; F.session.server = HOME;
  off.openScope('srv1', { id: 4, name: 'Kid', kid: true });
  assert.equal(off.mayDownload(), true);
  server.st[7] = { status: 'queued', progress: 0 };
  assert.equal(await off.downloadVideo(movie, '480'), true);
  assert.equal(entry('v7').state, 'preparing');
  assert.deepEqual(F.fsState.apiCalls[0], { path: '/api/items/7/offline', method: 'POST', body: { q: '480' } });
  assert.equal(await off.downloadVideo(movie, '480'), false, 'finns redan');
  server.st[7] = { status: 'running', progress: 40 };
  await until(() => entry('v7').prep === 40, 'förberedelsen 40 %');
  server.st[7] = ready(7, { subs: [{ id: 's1', lang: 'sv', label: 'Svenska', forced: false, url: '/api/stream/7/subs/s1?t=tok7' }] });
  const task = await until(() => lastTask('v7.mp4'), 'nedladdningen');
  assert.equal(task.url, HOME + '/api/stream/7/offline-file?q=480&t=tok7', 'hemadressen när den är bekräftad');
  assert.equal(task.kind, 'fresh');
  task.progress(500, 1000);
  await until(() => entry('v7').got === 500, 'förloppet');
  assert.equal(c.progressOf(entry('v7')).part, 0.5);
  task.finish(1000);
  await until(() => entry('v7').state === 'done', 'klar');
  const e = entry('v7');
  assert.equal(e.size, 1000); assert.equal(e.subs.length, 1); assert.equal(e.subs[0].label, 'Svenska'); assert.equal(e.art, true);
  const local = off.localVideo(7);
  assert.ok(local.uri.endsWith('/srv1-4/v7.mp4'), local.uri);
  assert.match(await off.readText(local.subs[0].name), /Hej/);
  assert.equal(off.localVideo(8), null);
  await new Promise((r) => setTimeout(r, 10));
  const saved = JSON.parse(new F.File('mem:/doc/offline/srv1-4/list.json').textSync());
  assert.equal(saved.list[0].state, 'done', 'listan sparas i profilens mapp');
});

test('offline.ts: hemadressen slutar svara mitt i – fortsätter från den sparade adressen där den var', { skip }, async () => {
  F.session.saved = SAVED; F.session.server = HOME;
  server.st[8] = ready(8);
  await off.downloadVideo({ ...movie, id: 8 }, '480');
  const t1 = await until(() => lastTask('v8.mp4'), 'första försöket');
  assert.ok(t1.url.startsWith(HOME));
  t1.partial(300);
  t1.fail('Unable to resolve host "192.168.1.10"');
  const t2 = await until(() => lastTask('v8.mp4') !== t1 && lastTask('v8.mp4'), 'andra försöket');
  assert.equal(F.session.server, SAVED, 'appen går tillbaka till den sparade adressen');
  assert.equal(t2.kind, 'resume'); assert.equal(t2.saved.resumeData, '300', 'vidare från 300 byte');
  assert.ok(t2.url.startsWith(SAVED + '/api/stream/8/offline-file'));
  t2.finish(1000);
  await until(() => entry('v8').state === 'done', 'klar');
});

test('offline.ts: paus och fortsätt (Android: från filens längd med ny länk; iPhone: sparat läge, ny länk när den gamla gått ut)', { skip }, async () => {
  F.session.server = SAVED;
  server.st[9] = ready(9);
  await off.downloadVideo({ ...movie, id: 9 }, '480');
  const t1 = await until(() => lastTask('v9.mp4'));
  t1.partial(200);
  off.pause('v9');
  await until(() => entry('v9').state === 'paused' && !lastTask('v9.mp4'), 'pausad');
  server.st[9] = ready(9, { url: '/api/stream/9/offline-file?q=480&t=ny' });
  off.resume('v9');
  const t2 = await until(() => lastTask('v9.mp4'), 'fortsätter');
  assert.equal(t2.kind, 'resume'); assert.equal(t2.saved.resumeData, '200'); assert.ok(t2.url.endsWith('t=ny'), 'ny token');
  t2.finish(1000);
  await until(() => entry('v9').state === 'done');

  globalThis.__os = 'ios';
  server.st[10] = ready(10);
  await off.downloadVideo({ ...movie, id: 10 }, '480');
  const i1 = await until(() => lastTask('v10.mp4'));
  off.pause('v10');
  await until(() => entry('v10').state === 'paused' && entry('v10').resume, 'sparat läge');
  assert.equal(entry('v10').resume.resumeData, 'ios-data');
  off.resume('v10');
  const i2 = await until(() => lastTask('v10.mp4') !== i1 && lastTask('v10.mp4'));
  assert.equal(i2.kind, 'resume'); assert.equal(i2.saved.resumeData, 'ios-data');
  i2.fail('UnableToDownloadException: server returned HTTP 401'); // tokenen i den sparade länken har gått ut
  const i3 = await until(() => lastTask('v10.mp4') !== i2 && lastTask('v10.mp4'), 'börjar om');
  assert.equal(i3.kind, 'fresh');
  i3.finish(1000);
  await until(() => entry('v10').state === 'done');
  assert.equal(entry('v10').resume, null);
  globalThis.__os = 'android';
});

test('offline.ts: avbryt tar bort filen, nej från servern syns direkt, fel och inget nät', { skip }, async () => {
  server.st[11] = ready(11);
  await off.downloadVideo({ ...movie, id: 11 }, '480');
  const t = await until(() => lastTask('v11.mp4'));
  t.partial(100);
  await off.remove('v11');
  assert.equal(t.state, 'cancelled'); assert.equal(entry('v11'), undefined);
  assert.equal(new F.File('mem:/doc/offline/srv1-4/v11.mp4').exists, false);
  // Familjefiltret eller barnprofilens gränser: servern svarar 403 redan när man trycker
  server.st[12] = new F.ApiError('Familjefiltret är på för profilen – titeln spelas med tystade svordomar via vanlig uppspelning', 403);
  await assert.rejects(off.downloadVideo({ ...movie, id: 12 }, '480'), /Familjefiltret/);
  assert.equal(entry('v12'), undefined);
  // Servern svarar 404 på filen: fel med förklaring, Försök igen köar igen
  server.st[13] = ready(13);
  await off.downloadVideo({ ...movie, id: 13 }, '480');
  (await until(() => lastTask('v13.mp4'))).fail('HTTP 404');
  await until(() => entry('v13').state === 'error');
  assert.equal(entry('v13').error, 'Filen finns inte längre på servern.');
  // Inget nät: väntar och försöker igen av sig själv
  server.st[13] = new F.ApiError('Kunde inte ansluta', 0);
  off.resume('v13');
  await until(() => /Väntar på kontakt/.test(entry('v13').error || ''), 'väntar på nätet');
  assert.equal(entry('v13').state, 'queued');
  server.st[13] = ready(13);
  (await until(() => lastTask('v13.mp4'), 'nytt försök efter en stund')).finish(1000);
  await until(() => entry('v13').state === 'done');
  // För lite plats på telefonen
  globalThis.__free = 500;
  server.st[14] = ready(14, { size: 5e9 });
  await off.downloadVideo({ ...movie, id: 14 }, '480');
  await until(() => entry('v14').state === 'error');
  assert.match(entry('v14').error, /inte plats/);
  globalThis.__free = undefined;
  await off.remove('v14');
});

test('offline.ts: ljudbok med flera filer', { skip }, async () => {
  server.books[9] = { id: 9, title: 'Boken', author: 'A', duration: 7200, position: 0, chapters: [], files: [{ id: 1, offset: 0, duration: 3600, url: '/f1?t=b' }, { id: 2, offset: 3600, duration: 3600, url: '/f2?t=b' }] };
  assert.equal(await off.downloadBook(9), true);
  // Filen laddas ner som .audio och får sedan ändelse efter innehållet (MP3 med ID3, M4B med ftyp)
  (await until(() => lastTask('b9.0.audio'), 'första filen')).finish(400, [...Buffer.from('ID3'), 4, 0]);
  (await until(() => lastTask('b9.1.audio'), 'andra filen')).finish(600, [0, 0, 0, 0x20, ...Buffer.from('ftypM4B ')]);
  await until(() => entry('b9').state === 'done');
  assert.equal(entry('b9').size, 1000);
  const b = off.localBook(9);
  assert.equal(b.files.length, 2); assert.equal(b.files[1].offset, 3600); assert.ok(b.files[1].uri.endsWith('b9.1.m4b'), b.files[1].uri);
  assert.deepEqual(entry('b9').files.map((f) => f.name), ['b9.0.mp3', 'b9.1.m4b']);
  assert.equal(new F.File('mem:/doc/offline/srv1-4/b9.0.audio').exists, false, 'den gamla filen finns inte kvar');
  assert.ok(off.localArt('book', 9));
});

test('offline.ts: poddavsnitt – play-adressen, filen, bilden, positionen utan nät och kontrollen', { skip }, async () => {
  F.session.saved = SAVED; F.session.server = SAVED;
  F.fsState.apiCalls.length = 0;
  // Skärmtiden slut (eller barnprofil): servern säger nej direkt, inget läggs till
  server.pods[45] = new F.ApiError('Tiden är slut för i dag.', 403);
  await assert.rejects(off.downloadEpisode({ ...pod, id: 45 }), /Tiden är slut/);
  assert.equal(entry('p45'), undefined);
  let n = 0;
  server.pods[44] = () => ({ url: `/api/podcasts/episodes/44/stream?t=pod${++n}` });
  const nets = [];
  const realNet = F.fsState.net;
  F.fsState.net = async (url) => { nets.push(url); return 'jpg'; };
  assert.equal(await off.downloadEpisode(pod), true);
  assert.equal(await off.downloadEpisode(pod), false, 'finns redan');
  assert.equal(entry('p44').kind, 'podcast');
  // Ny play-adress när nedladdningen börjar (tokenen gäller ett dygn), som Android- och iPhone-appen
  const task = await until(() => lastTask('p44.0.audio'), 'nedladdningen');
  assert.equal(task.url, SAVED + '/api/podcasts/episodes/44/stream?t=pod2');
  assert.equal(F.fsState.apiCalls.filter((x) => x.path === '/api/podcasts/episodes/44/play').length, 2);
  task.progress(100, 400);
  await until(() => entry('p44').size === 400, 'storleken från nedladdningen');
  task.finish(400);
  await until(() => entry('p44').state === 'done', 'klar');
  assert.equal(entry('p44').size, 400);
  assert.ok(nets.some((u) => u.includes('/api/podcasts/5/image?w=300')), 'poddens bild sparas');
  F.fsState.net = realNet;
  const local = off.localEpisode(44);
  assert.ok(local.uri.endsWith('/p44.0.mp3'), 'okänt innehåll: mp3, som iPhone-appen – ' + local.uri);
  assert.ok(local.art && off.localArt('podcast', 44));
  assert.equal(off.localVideo(44), null, 'inte en film');
  // Positionen utan nät: sparas och skickas med at när nätet kommer tillbaka
  server.progress = new F.ApiError('Kunde inte ansluta', 0);
  off.savePosition('podcast', 44, 1500);
  await off.syncPending();
  assert.equal(entry('p44').pending.pos, 1500);
  server.progress = null;
  await off.syncPending();
  assert.equal(entry('p44').pending, null);
  const call = F.fsState.apiCalls.filter((x) => x.path === '/api/podcasts/episodes/44/progress').pop();
  assert.equal(call.body.position, 1500); assert.ok(call.body.at > 1.7e9);
  // Ta bort under nedladdningen: ingen omkodning att stoppa på servern (DELETE /api/items/…/offline gäller filmer)
  server.pods[46] = { url: '/api/podcasts/episodes/46/stream?t=x' };
  await off.downloadEpisode({ ...pod, id: 46 });
  await until(() => lastTask('p46.0.audio'));
  await off.remove('p46');
  assert.equal(F.fsState.apiCalls.filter((x) => /\/api\/items\/46\//.test(x.path)).length, 0);
});

test('offline.ts: ljud som laddades ner som .audio får rätt ändelse när listan öppnas – och spelas som förut när det inte går', { skip }, async () => {
  globalThis.__os = 'ios';
  const dir = 'mem:/doc/offline/' + c.scopeOf('srv9', 1);
  const old = (fail) => {
    off.closeScope();
    F.fsState.failRename = fail;
    for (const k of [...F.fsState.files.keys()]) if (k.startsWith(dir + '/')) F.fsState.files.delete(k);
    const d = new F.Directory(dir); d.create();
    const b = { ...c.bookEntry({ id: 9, title: 'Boken', duration: 7200, files: [{ id: 1, offset: 0, duration: 3600 }, { id: 2, offset: 3600, duration: 3600 }] }), state: 'done' };
    b.files = b.files.map((f) => ({ ...f, done: true, size: 10 }));
    const p = { ...c.podEpisodeEntry(pod), state: 'done', files: [{ ...c.podEpisodeEntry(pod).files[0], done: true, size: 10 }] };
    new F.File(d, 'b9.0.audio').writeSync('ID3xxxx'); new F.File(d, 'b9.1.audio').writeSync('\0\0\0 ftypM4B xx');
    new F.File(d, 'p44.0.audio').writeSync('OggSxxxx');
    new F.File(d, 'list.json').writeSync(JSON.stringify({ list: [b, p] }));
    off.openScope('srv9', { id: 1, name: 'Anna' });
  };
  old(false);
  assert.deepEqual(entry('b9').files.map((f) => f.name), ['b9.0.mp3', 'b9.1.m4b']);
  assert.equal(entry('p44').files[0].name, 'p44.0.ogg');
  assert.ok(off.localBook(9).files[1].uri.endsWith('/b9.1.m4b'));
  assert.ok(off.localEpisode(44).uri.endsWith('/p44.0.ogg'));
  assert.equal(new F.File(dir + '/b9.0.audio').exists, false);
  const saved = JSON.parse(new F.File(dir + '/list.json').textSync());
  assert.deepEqual(saved.list.map((e) => e.files.map((f) => f.name)), [['b9.0.mp3', 'b9.1.m4b'], ['p44.0.ogg']], 'sparas direkt');
  // Namnbytet misslyckas: filerna behåller .audio och spelas som förut
  old(true);
  assert.deepEqual(entry('b9').files.map((f) => f.name), ['b9.0.audio', 'b9.1.audio']);
  assert.ok(off.localBook(9).files[0].uri.endsWith('/b9.0.audio'));
  assert.ok(off.localEpisode(44).uri.endsWith('/p44.0.audio'));
  // Bytt namn förut men listan hann inte sparas (appen stängdes): filen hittas med sin nya ändelse, posten finns kvar
  off.closeScope();
  F.fsState.failRename = false;
  new F.File(dir + '/p44.0.audio').rename('p44.0.ogg');
  off.openScope('srv9', { id: 1, name: 'Anna' });
  assert.equal(entry('p44').files[0].name, 'p44.0.ogg');
  assert.ok(off.localEpisode(44));
  off.closeScope();
  off.openScope('srv1', { id: 4, name: 'Kid', kid: true });
  globalThis.__os = 'android';
});

test('offline.ts: positioner utan nät skickas med at när servern svarar', { skip }, async () => {
  F.fsState.apiCalls.length = 0;
  server.progress = new F.ApiError('Kunde inte ansluta', 0);
  off.savePosition('movie', 7, 1234);
  assert.equal(entry('v7').pending.pos, 1234);
  await off.syncPending();
  assert.equal(entry('v7').pending.pos, 1234, 'inget nät: ligger kvar');
  server.progress = null;
  await off.syncPending();
  assert.equal(entry('v7').pending, null);
  const call = F.fsState.apiCalls.filter((x) => x.path === '/api/items/7/progress').pop();
  assert.equal(call.body.position, 1234); assert.ok(call.body.at > 1.7e9, 'at i Unix-sekunder');
  assert.equal(off.pendingCount(), 0);
});

test('offline.ts: skärmtid utan nät följer senaste status och tiden som räknats här', { skip }, async () => {
  const d = new Date();
  off.noteScreen({ limited: true, day: c.localDay(d), daily: 60, extra: 0, used: 3540, remaining: 60, from: null, until: null, audio: false });
  assert.equal(off.screenGate().allowed, true);
  off.countOffline(45); off.countOffline(45);
  assert.equal(off.screenGate().allowed, false);
  assert.equal(off.screenGate(true).allowed, true, 'ljud räknas inte med den regeln');
  off.noteScreen({ limited: false });
  assert.equal(off.screenGate().allowed, true);
});

test('offline.ts: tiden utan nät lämnas in när nätet är tillbaka och sparas mellan starter', { skip }, async () => {
  const d = new Date(), st = { limited: true, day: c.localDay(d), daily: 60, extra: 0, used: 0, remaining: 3600, from: null, until: null, audio: true };
  // Förra testets tid (90 s) lämnas in först: servern tar emot allt
  server.offline = (o) => ({ added: 90, done: o.body.entries.map((e) => e.id), stop: false, screenTime: { limited: false } });
  await off.syncPending();
  off.noteScreen(st);
  server.offline = new F.ApiError('Kunde inte ansluta', 0);
  off.countOffline(30); off.countOffline(20, true);
  assert.equal(off.screenGate().left, 3550);
  await off.syncPending();
  const calls = () => F.fsState.apiCalls.filter((x) => x.path === '/api/screentime/offline');
  const first = calls().pop();
  assert.equal(first.method, 'POST'); assert.match(first.body.device, /^expo-/);
  assert.deepEqual(first.body.entries.map((e) => [e.seconds, e.audio]), [[30, false], [20, true]]);
  assert.equal(off.screenGate().left, 3550, 'inget nät: ligger kvar');
  // Appen startar om: posterna och enhetens id finns kvar
  off.closeScope(); off.openScope('srv1', { id: 4, name: 'Kid', kid: true });
  assert.equal(off.screenGate().left, 3550);
  server.offline = (o) => ({ added: 50, done: o.body.entries.map((e) => e.id), stop: false, screenTime: { ...st, used: 50, remaining: 3550 } });
  await off.syncPending();
  const second = calls().pop();
  assert.equal(second.body.device, first.body.device, 'samma enhet');
  assert.deepEqual(second.body.entries.map((e) => e.id), first.body.entries.map((e) => e.id), 'samma id');
  assert.equal(off.screenGate().left, 3550, 'serverns status, inget dras av två gånger');
  const n = calls().length;
  await off.syncPending();
  assert.equal(calls().length, n, 'kön är tom: inget skickas');
  server.offline = undefined;
});

test('offline.ts: start utan nät, kontrollen när servern svarar, utloggning', { skip }, async () => {
  // Profilbyte och sedan "appen startar utan nät": den senaste profilens lista visas, pågående köas igen
  server.st[15] = ready(15);
  await off.downloadVideo({ ...movie, id: 15 }, '480');
  await until(() => lastTask('v15.mp4'));
  off.closeScope();
  assert.equal(off.count(), 0);
  const last = off.openLast('srv1');
  assert.deepEqual(last, { uid: 4, name: 'Kid', kid: true });
  assert.ok(off.count() >= 6);
  assert.equal(c.startView({ reachable: false, downloads: off.count() }), 'Downloads');
  assert.ok(['queued', 'paused'].includes(entry('v15').state));
  assert.equal(off.openLast('annan'), null, 'en server utan nedladdningar');
  // En annan profil på samma server har en egen, tom lista
  off.openScope('srv1', { id: 5, name: 'Vuxen' });
  assert.equal(off.count(), 0);
  off.openScope('srv1', { id: 4, name: 'Kid', kid: true });
  await off.remove('v15');
  // Servern svarar: en titel som profilen inte får se längre tas bort
  server.items['/api/items/8'] = new F.ApiError('Inte tillgänglig i den här profilen', 403);
  server.items['/api/podcasts/episodes/44'] = new F.ApiError('Inte tillgängligt i barnprofiler', 403);
  assert.ok(entry('p44'), 'poddavsnittet är nedladdat');
  await off.online(true);
  assert.equal(entry('v8'), undefined);
  assert.equal(entry('p44'), undefined, 'poddavsnittet kontrolleras mot /api/podcasts/episodes/:id');
  assert.ok(F.fsState.apiCalls.some((x) => x.path === '/api/podcasts/episodes/44'));
  assert.match(off.getNotice(), /^Filmen, Avsnitt 44 togs bort/);
  assert.ok(entry('v7'), 'tillåtna ligger kvar');
  // Kontot får inte ladda ner längre: allt tas bort
  await off.online(false);
  assert.equal(off.count(), 0); assert.equal(off.mayDownload(), false);
  assert.match(off.getNotice(), /får inte ladda ner/);
  await off.online(true);
  // Utloggning/borttagen server: alla profilers mappar för servern tas bort, andra servrar ligger kvar
  off.openScope('srv2', { id: 1, name: 'X' });
  server.st[16] = ready(16);
  await off.downloadVideo({ ...movie, id: 16 }, '480');
  (await until(() => lastTask('v16.mp4'))).finish(10);
  await until(() => entry('v16').state === 'done');
  off.openScope('srv1', { id: 5, name: 'Vuxen' });
  server.st[17] = ready(17);
  await off.downloadVideo({ ...movie, id: 17 }, '480');
  (await until(() => lastTask('v17.mp4'))).finish(10);
  await until(() => entry('v17').state === 'done');
  assert.equal(off.hasServerDownloads('srv1'), true);
  off.removeServer('srv1');
  assert.equal(off.hasServerDownloads('srv1'), false);
  assert.equal(new F.Directory('mem:/doc/offline/srv1-4').exists, false);
  assert.equal(new F.Directory('mem:/doc/offline/srv1-5').exists, false);
  assert.equal(off.openLast('srv1'), null);
  assert.equal(new F.Directory('mem:/doc/offline/srv2-1').exists, true, 'den andra servern ligger kvar');
});

test('offline.ts: Ta bort allt tar inte bort skärmtid som inte lämnats in', { skip }, async () => {
  off.openScope('srv2', { id: 1, name: 'X' });
  off.noteScreen({ limited: true, day: c.localDay(new Date()), daily: 60, extra: 0, used: 0, remaining: 3600, from: null, until: null, audio: false });
  server.offline = new F.ApiError('Kunde inte ansluta', 0);
  off.countOffline(40);
  off.removeAll();
  assert.equal(off.count(), 0);
  assert.equal(off.screenGate().allowed, true, 'statusen glöms');
  off.closeScope(); off.openScope('srv2', { id: 1, name: 'X' });
  let body = null;
  server.offline = (o) => { body = o.body; return { added: 40, done: o.body.entries.map((e) => e.id), stop: false, screenTime: null }; };
  await off.syncPending();
  assert.deepEqual(body.entries.map((e) => e.seconds), [40], 'lämnas in efter omstart');
  server.offline = undefined;
});

// Felet: midnatt som sluttid kom som "00:00" (extra tid till midnatt, en regel "till 00:00" i week) och lästes som 0 –
// allt stoppades efter gränsen. Servern skickar nu "24:00"; "00:00" från en äldre server läses också som midnatt.
// Samma fall som webben (test/screentime-nedladdning.test.js), Android (OfflineCoreTest.kt) och iPhone (OfflineCoreTests.swift).
test('skärmtid utan nät: midnatt som sluttid ("24:00", och "00:00" från en äldre server eller i week)', { skip }, () => {
  const at = (day, h, m = 0, s = 0) => new Date(2026, 10, day, h, m, s);
  const week = WEEK.map((d) => ({ ...d }));
  week[6] = { daily: 120, from: null, until: '24:00' };
  const fri = c.freshScreen({ ...dayStatus('2026-11-27', 5, 60), from: null, until: '24:00', remaining: 5400, week });
  assert.deepEqual(c.screenGate(fri, at(27, 23, 30)), { allowed: true, left: 1800, message: '' }, '23:30: en halvtimme till midnatt');
  assert.equal(c.screenGate(fri, at(27, 23, 59, 59)).left, 1);
  assert.equal(c.screenGate(c.freshScreen({ ...fri.status, until: '00:00' }), at(27, 23, 30)).left, 1800, 'äldre server: "00:00"');
  assert.deepEqual(c.screenGate(fri, at(28, 22)), { allowed: true, left: 7200, message: '' }, 'lördag ur week: till midnatt');
  week[6].until = '00:00';
  assert.equal(c.screenGate(c.freshScreen({ ...fri.status, week }), at(28, 22)).left, 7200, 'week med "00:00"');
  // Äldre server utan week: statusens sluttid minus dagens extra tid (24:00 − 60 min = 23:00)
  const { week: _, ...old } = fri.status;
  assert.match(c.screenGate(c.freshScreen(old), at(28, 23, 30)).message, /fram till 23:00/);
  // Från 20:00 till midnatt
  const eve = c.freshScreen({ ...fri.status, from: '20:00', until: '24:00' });
  assert.equal(c.screenGate(eve, at(27, 23)).left, 3600);
  assert.match(c.screenGate(eve, at(27, 19)).message, /mellan 20:00 och 24:00/);
});

// Felet: tiden till sluttiden räknades i väggklockans minuter (iPhone och Android i riktig tid). Natten då klockan
// ställs om skilde det en timme för ett fönster över 02–03.
test('skärmtid utan nät: tiden till sluttiden i riktig tid 29 mars och 25 oktober 2026', { skip }, () => {
  const night = (day) => ({ limited: true, day, daily: null, used: 0, extra: 0, remaining: null, from: '22:00', until: '04:00', audio: false, allowed: true });
  for (const [mon, day, left] of [[2, 29, 90 * 60], [9, 25, 210 * 60]]) {
    const iso = `2026-${String(mon + 1).padStart(2, '0')}-${day}`;
    assert.equal(c.screenGate(c.freshScreen(night(iso)), new Date(2026, mon, day, 1, 30)).left, left, `samma dag ${iso}`);
    const eve = c.freshScreen(night(`2026-${String(mon + 1).padStart(2, '0')}-${day - 1}`));
    assert.equal(c.screenGate(eve, new Date(2026, mon, day, 1, 30)).left, left, `dagen efter statusen ${iso}`);
    assert.equal(c.screenGate(eve, new Date(2026, mon, day - 1, 23)).left, left + 150 * 60, `från kvällen före ${iso}`);
  }
  const second = new Date(new Date(2026, 9, 25, 1, 30).getTime() + 2 * 3600e3); // 02:30 andra gången (vintertid)
  assert.equal(second.getHours(), 2);
  assert.equal(c.screenGate(c.freshScreen(night('2026-10-25')), second).left, 90 * 60);
});

test('Nedladdat: avsnittets rad och titel skrivs på appens språk när de visas, inte när posten skapades', { skip }, async () => {
  const i18n = await import('../apps/expo/src/i18n.ts');
  try {
    // Posten skapas på svenska, avsnittet saknar namn ("Avsnitt 3" från servern)
    const e = c.videoEntry(ep(3), '720');
    assert.equal(e.sub, 'Serien · S1 · A3');
    assert.equal(c.subOf(e), 'Serien · S1 · A3'); assert.equal(c.epCode(e), 'S1 · A3'); assert.equal(c.titleOf(e), 'Avsnitt 3');
    // Byter appen till engelska visas samma post på engelska
    i18n.setLangChoice('en');
    assert.equal(c.subOf(e), 'Serien · S1 · E3'); assert.equal(c.epCode(e), 'S1 · E3'); assert.equal(c.titleOf(e), 'Episode 3');
    // En post som skapades på engelska ("Episode 3") blir svensk igen
    const en = c.videoEntry(ep(3), '720');
    assert.equal(en.sub, 'Serien · S1 · E3');
    i18n.setLangChoice('sv');
    assert.equal(c.subOf({ ...en, title: 'Episode 3' }), 'Serien · S1 · A3'); assert.equal(c.titleOf({ ...en, title: 'Episode 3' }), 'Avsnitt 3');
    // Äldre post utan show: seriens namn tas ur den sparade raden (utan koden sist), även med " · " i namnet
    assert.equal(c.subOf({ ...e, show: null, sub: 'Serien · Del två · S1 · E3' }), 'Serien · Del två · S1 · A3');
    assert.equal(c.subOf({ ...e, show: null, sub: 'S1 · E3' }), 'S1 · A3');
    // Titlar med namn, filmer, böcker och avsnitt utan nummer lämnas som de är
    assert.equal(c.titleOf({ kind: 'episode', title: 'Pilot' }), 'Pilot');
    assert.equal(c.titleOf({ kind: 'movie', title: 'Avsnitt 3' }), 'Avsnitt 3');
    assert.equal(c.subOf(c.videoEntry(movie, '480')), '2020');
    assert.equal(c.subOf({ ...e, season: null }), e.sub);
  } finally { i18n.setLangChoice('sv'); }
});
