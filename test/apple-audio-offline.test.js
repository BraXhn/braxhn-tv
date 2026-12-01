// iOS-appens nedladdade ljudböcker och poddavsnitt (apps/apple/Shared/AudioOfflineCore.swift + OfflineAudio.swift och
// SpokenPlayer i Listen.swift). Swift kompileras inte här (bara i GitHub Actions på macOS), så det här är statiska
// kontroller: reglerna är samma som Android-appens (AudioDownloadCore.kt, provad på JVM i AudioDownloadCoreTest.kt) och
// Expo-appens (offlinecore.ts, music.ts), och appen använder dem där det spelar roll: bara med rätten att ladda ner, per
// server och profil, spelas utan nät, positionen sparas med at och skärmtiden räknas för ljud utan nät när profilens
// regel gäller ljud. Felet före: iOS-appen kunde inte ladda ner ljud alls, så en ljudbok tystnade utan nät.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.join(import.meta.dirname, '..');
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');
const SH = ['apps', 'apple', 'Shared'];
// Kommentarer bort, så att en regel som bara står i en kommentar inte räknas
const code = (s) => s.split('\n').map((l) => l.replace(/(^|[^:"])\/\/.*$/, '$1')).join('\n');
const coreRaw = read(...SH, 'AudioOfflineCore.swift');
const core = code(coreRaw);
const audio = code(read(...SH, 'OfflineAudio.swift'));
const off = code(read(...SH, 'Offline.swift'));
const offcore = code(read(...SH, 'OfflineCore.swift'));
const listen = code(read(...SH, 'Listen.swift'));
const KT = ['apps', 'automotive', 'app', 'src', 'main', 'java', 'net', 'braxhn', 'tv'];
const kt = read(...KT, 'AudioDownloadCore.kt');
const ktAudio = read(...KT, 'OfflineAudio.kt');
const contract = JSON.parse(read('test', 'contracts', 'apps.json'));

/** Kroppen i en Swift-funktion (fram till nästa func på samma nivå eller filens slut) */
function fn(src, name) {
  const i = src.indexOf(`func ${name}(`);
  assert.ok(i >= 0, `func ${name} saknas`);
  const rest = src.slice(i + 5);
  const j = rest.search(/\n {4}(?:(?:private|fileprivate|static|mutating|@discardableResult) )*func |\n}\n/);
  return src.slice(i, j < 0 ? undefined : i + 5 + j);
}

/** En typ i filen (fram till nästa typ på översta nivån) */
function block(src, head) {
  const i = src.indexOf(head);
  assert.ok(i >= 0, `${head} saknas`);
  const j = src.slice(i + head.length).search(/\n(?:enum|struct|final class|class|extension) /);
  return src.slice(i, j < 0 ? undefined : i + head.length + j);
}

test('AudioOfflineCore.swift är en ren typ: bara Foundation', () => {
  const imports = [...coreRaw.matchAll(/^import (\w+)/gm)].map((m) => m[1]);
  assert.deepEqual(imports, ['Foundation']);
  for (const bad of ['UserDefaults', 'FileManager', 'URLSession', 'AppModel', 'AudioDownloads.shared', 'AVPlayer']) assert.ok(!core.includes(bad), `AudioOfflineCore använder ${bad}`);
});

test('posten och filerna: samma regler som Android-appens AudioPlan (en fil per ljudfil i bokens ordning)', () => {
  // "b12" för bok 12, "p12" för avsnitt 12, "a12" för album 12: böckernas, poddarnas och albumens filer krockar inte
  // (albumen: test/apple-music-offline.test.js)
  assert.match(core, /\(kind == ProgressQueue\.book \? "b" : kind == AudioKind\.album \? "a" : "p"\) \+ String\(id\)/);
  assert.match(kt, /\(when \(kind\) \{ ProgressQueue\.BOOK -> "b"; MusicKind\.ALBUM -> "a"; else -> "p" \}\) \+ id/);
  const b = block(core, 'struct AudioPlan');
  assert.match(b, /\.sorted \{ \(\$0\.offset \?\? 0\) < \(\$1\.offset \?\? 0\) \}/, 'i bokens ordning');
  assert.match(kt, /sortedBy \{ it\.offset \}/);
  assert.match(b, /guard !src\.isEmpty else \{ return nil \}/, 'en bok utan filer: inget att ladda ner');
  assert.match(b, /let dur = \(b\.duration \?\? 0\) > 0 \? \(b\.duration \?\? 0\) : end/, 'utan längd: där sista filen slutar');
  assert.match(b, /urls: src\.map \{ \$0\.url \}/);
  const e = b;
  assert.match(e, /files: \[AudioFile\(id: id, offset: 0, duration: d\)\], art: podcast != nil\),\s*urls: \[url\]/);
  // Kontrollen när servern svarar: bokens och avsnittets egen sida (403/404 = tas bort)
  assert.match(core, /r\.isBook \? "\/api\/audiobooks\/book\/\\\(r\.id\)" : "\/api\/podcasts\/episodes\/\\\(r\.id\)"/);
  assert.match(kt, /ProgressQueue\.BOOK -> "\/api\/audiobooks\/book\/\$\{r\.id\}"\s+MusicKind\.ALBUM -> "\/api\/music\/albums\/\$\{r\.id\}"\s+else -> "\/api\/podcasts\/episodes\/\$\{r\.id\}"/);
});

test('bakgrundsuppgiftens märkning: ljudets och filmernas blandas aldrig ihop', () => {
  assert.match(core, /"audio \\\(key\) \\\(index\) \\\(scope\)"/);
  const p = block(core, 'enum AudioTag');
  assert.match(p, /p\.count == 4, p\[0\] == "audio"/);
  assert.match(p, /k == "b" \|\| k == "p" \|\| k == "a", Int\(p\[1\]\.dropFirst\(\)\) != nil/);
  // Filmernas märkning börjar med ett tal (DownloadTag.parse kräver det), så "audio …" är aldrig en film
  assert.match(fn(offcore, 'parse'), /guard let id = Int\(parts\[0\]\), id > 0 else \{ return nil \}/);
  // Delegaten tar ljudet först, i alla tre händelserna
  const deleg = off.slice(off.indexOf('private final class DownloadDelegate'), off.indexOf('struct DownloadsView'));
  assert.match(deleg, /if AudioTag\.parse\(tag\) != nil \{[\s\S]*?AudioDownloads\.shared\.progress\(tag, written: totalBytesWritten, total: totalBytesExpectedToWrite\)/);
  assert.match(deleg, /if let tag = downloadTask\.taskDescription, let a = AudioTag\.parse\(tag\) \{ audioFinished\(downloadTask, tag: tag, a: a, location: location\); return \}/);
  assert.match(deleg, /if let error, let tag = task\.taskDescription, AudioTag\.parse\(tag\) != nil \{[\s\S]*?AudioDownloads\.shared\.fileFailed\(tag, message: msg\)/);
  // Filen flyttas till profilens mapp i märkningen innan metoden returnerar
  assert.match(fn(off, 'audioFinished'), /let dest = downloadFolder\(a\.scope, create: true\)\.appendingPathComponent\(name\)[\s\S]*try fm\.moveItem\(at: location, to: dest\)/);
});

test('filens ändelse: varje ljudtyp som servern skickar för böcker och poddar får en ändelse AVPlayer känner igen', () => {
  // Swifts switch → { mime: ändelse }
  const sw = block(core, 'enum AudioExt');
  const map = {};
  for (const m of sw.matchAll(/case ((?:"[^"]+"(?:, )?)+): return "(\w+)"/g)) for (const t of m[1].match(/"[^"]+"/g)) map[t.slice(1, -1)] = m[2];
  assert.match(sw, /default: return "mp3"/);
  const of = (mime) => map[String(mime).toLowerCase().split(';')[0].trim()] || 'mp3';
  assert.equal(of('audio/mpeg'), 'mp3');
  assert.equal(of('audio/mp4'), 'm4a');
  assert.equal(of('audio/aac'), 'aac');
  assert.equal(of('audio/flac'), 'flac');
  assert.equal(of('audio/x-m4a; charset=binary'), 'm4a');
  assert.match(sw, /\.split\(separator: ";"\)\.first/, 'parametrar efter ; räknas inte');
  // Det som servern kan svara (server/music.js MIME och EXT_MIME, server/podcasts.js) har en egen rad
  const music = read('server', 'music.js');
  const types = new Set([...music.matchAll(/'(audio\/[a-z0-9.+-]+)'/g)].map((m) => m[1]));
  for (const t of read('server', 'podcasts.js').matchAll(/'(audio\/[a-z0-9.+-]+)'/g)) types.add(t[1]);
  assert.ok(types.size >= 6, 'serverns ljudtyper hittades');
  for (const t of types) assert.ok(map[t], `${t} saknas i AudioExt.of`);
  // Appen ber om format som AVPlayer spelar (som strömmarna)
  assert.match(audio, /static let caps = "mp3,aac,flac,alac"/);
  assert.match(listen, /URLQueryItem\(name: "a", value: "mp3,aac,flac,alac"\)/);
});

test('var uppspelningen börjar och den senaste positionen: samma regler som Android-appens AudioResume', () => {
  assert.match(core, /static let end: Double = 15\b/); assert.match(kt, /const val END = 15\.0/);
  const s = block(core, 'enum AudioResume');
  // Väntar en position härifrån gäller den; annars serverns (färdig = från början); annars den i appen
  assert.match(s, /if let l = local, !l\.sent \{ p = l\.pos \}\s*else if let s = server \{ p = s\.done \? 0 : s\.pos \}\s*else if let l = local \{ p = l\.pos \}/);
  assert.match(kt, /local != null && !local\.sent -> local\.pos\s*server != null -> if \(serverDone\) 0\.0 else server\s*local != null -> local\.pos/);
  assert.match(s, /return duration > 0 && p >= duration - end \? 0 : p/, 'nära slutet: från början');
  const n = s;
  assert.match(n, /if new\.at > old\.at \{ return new \}/, 'ett äldre anrop som kommer tillbaka sent ersätter inte en nyare position');
  assert.match(n, /o\.sent = old\.sent \|\| new\.sent/);
  // Tiden som spelats: väggklocka utan pauser, och aldrig negativ
  const clk = block(core, 'struct PlayClock');
  assert.match(clk, /if on \{ if since == nil \{ since = now \} \}\s*else \{ if let s = since \{ acc \+= max\(0, now - s\) \}; since = nil \}/);
  assert.match(clk, /if let s = since \{ acc \+= max\(0, now - s\); since = now \}/);
  // Förloppet för flera filer: okända storlekar räknas som de kända
  assert.match(block(core, 'enum AudioProgress'), /let total = sum \+ avg \* Double\(parts\.count - known\.count\)/);
});

test('nedladdningen: bara med rätten att ladda ner, per server och profil, bokens filer med offset och avsnittet via /play', () => {
  const st = fn(audio, 'start');
  assert.match(st, /guard let sc = scope else/, 'profilen måste vara känd');
  assert.match(st, /guard model\.user\?\.canDownload != false else/, 'poddarnas play-adress kontrollerar inte rätten, så appen gör det');
  assert.match(st, /guard scope == sc else \{ publish\(\); return \}/, 'profilen byttes under tiden');
  assert.match(st, /model\.savedAbsolute\(u\)/, 'den sparade adressen, som nås även utanför hemmet');
  assert.match(st, /task\.taskDescription = AudioTag\.make\(key: key, index: i, scope: sc\)/);
  assert.match(fn(audio, 'downloadBook'), /model\.get\("\/api\/audiobooks\/book\/\\\(id\)\/offline", \[URLQueryItem\(name: "a", value: AudioDownloads\.caps\)\]\)/);
  assert.match(fn(audio, 'downloadEpisode'), /model\.get\("\/api\/podcasts\/episodes\/\\\(e\.id\)\/play"\)/);
  // Listan och filerna ligger i profilens mapp (samma som filmerna: utloggningen tar bort dem)
  assert.match(audio, /downloadFolder\(sc\)\.appendingPathComponent\("audio\.json"\)/);
  assert.match(fn(audio, 'open'), /LoginPrint\.scope\(server: model\.server, token: model\.token\)/);
  assert.match(fn(audio, 'open'), /if let old = scope, old != sc \{ SpokenPlayer\.shared\.stopLocal\(saving: false\) \}/, 'profilbyte: den förras bok slutar spela');
  // En bok blir nedladdad först när alla filer är klara; ingen som väntar = filen tas bort
  const done = fn(audio, 'fileDone');
  assert.match(done, /guard var p = pending\[pid\], p\.names\.indices\.contains\(t\.index\) else \{\s*try\? FileManager\.default\.removeItem/);
  assert.match(done, /settle\(pid\)/);
  assert.match(fn(audio, 'settle'), /let done = p\.record\.isAlbum \? AlbumFetch\.todo\(p\.record\)\.isEmpty : p\.names\.allSatisfy \{ !\$0\.isEmpty \}/);
  assert.match(fn(audio, 'complete'), /let k = AlbumFetch\.kept\(r\)[\s\S]*k\.allSatisfy/, 'en bok: alla filer (kept = alla)');
  // Samma som Android: en fil som inte går att ladda ner tar bort hela boken (ett album bara låten: apple-music-offline)
  assert.match(fn(audio, 'fileFailed'), /guard p\.record\.isAlbum else \{[\s\S]*drop\(p\)\s*return\s*\}/);
  assert.match(ktAudio, /if \(status == DownloadManager\.STATUS_FAILED\) \{\s*if \(!album\) throw/);
});

test('när servern svarar: utan rätten tas allt bort, och böcker/avsnitt som profilen inte får ha (403/404)', () => {
  const o = fn(audio, 'online');
  assert.match(o, /DownloadAccess\.removeAll\(canDownload: user\.canDownload \?\? true/);
  assert.match(o, /DownloadAccess\.due\(last: checked\[sc\], now: now\)/);
  assert.match(o, /model\.get\(AudioAccess\.checkPath\(r\)\)/);
  assert.match(o, /switch DownloadAccess\.verdict\(status\)/);
  assert.match(o, /case \.stop: checked\[sc\] = nil; break check/);
  assert.match(fn(off, 'changed'), /AudioDownloads\.shared\.open\(model: model\)\s*if model\.user != nil \{ Task \{ await AudioDownloads\.shared\.online\(model: model\) \} \}/);
});

test('Logga ut: boken slutar spela, pågående ljud avbryts och frågan om nedladdningar gäller även ljudet', () => {
  const s = fn(off, 'signOut');
  const a = s.indexOf('stopLocal(saving: true)'), b = s.indexOf('flushNow()'), c = s.indexOf('AudioDownloads.shared.removeServer(model.server)'), d = s.indexOf('model.logout()');
  assert.ok(a > 0 && a < b && b < c && c < d, 'ordningen: spara positionen, skicka kön, ta bort, logga ut');
  assert.match(fn(off, 'hasDownloads'), /Downloads\.shared\.hasServerDownloads\(model\.server\) \|\| AudioDownloads\.shared\.hasPending\(model\.server\)/);
  const r = fn(audio, 'removeServer');
  assert.match(r, /where DownloadScope\.ofServer\(p\.scope, server: server\) \{ drop\(p\) \}/);
  assert.match(r, /k\.hasPrefix\("audiopos\."\) && DownloadScope\.ofServer/);
});

test('SpokenPlayer spelar en nedladdad bok eller ett avsnitt från filerna, utan att vänta på nätet', () => {
  const pb = listen.slice(listen.indexOf('func play(book id: Int'), listen.indexOf('func play(episode e: Episode'));
  assert.ok(pb.indexOf('AudioDownloads.shared.local(ProgressQueue.book, id)') > 0 && pb.indexOf('AudioDownloads.shared.local') < pb.indexOf('/play"'), 'bok: nedladdad före strömmen');
  const pe = listen.slice(listen.indexOf('func play(episode e: Episode'), listen.indexOf('func playLocal('));
  assert.ok(pe.indexOf('AudioDownloads.shared.local(ProgressQueue.pod, e.id)') > 0 && pe.indexOf('AudioDownloads.shared.local') < pe.indexOf('/play"'), 'avsnitt: nedladdat före strömmen');
  const pl = fn(listen, 'playLocal');
  // Skärmtiden för ljud först (servern frågas bara när appens räkning säger nej)
  assert.match(pl, /var gate = OfflineScreen\.gateNow\(model, audio: true\)\s*if !gate\.allowed, await OfflineScreen\.refresh\(model\) \{ gate = OfflineScreen\.gateNow\(model, audio: true\) \}\s*if !gate\.allowed \{ model\.notice = OfflineScreen\.message\(gate\); return \}/);
  // Serverns position bara om ingen härifrån väntar, och högst 4 s
  assert.match(pl, /if start == nil, local\?\.sent != false \{\s*server = await Self\.quick\(4\)/);
  assert.match(pl, /begin\(t, at: AudioResume\.start\(server: server, local: local, duration: r\.duration, from: start\)\)/);
  assert.match(pl, /local: urls/);
  // Filerna på enheten används, och de har ingen token som går ut
  assert.match(fn(listen, 'load'), /if let l = tr\.local \{ guard l\.indices\.contains\(i\) else \{ return \}; url = l\[i\] \}/);
  assert.match(listen, /private var urlsStale: Bool \{ track\?\.local == nil && /);
  assert.match(fn(listen, 'refreshThenSeek'), /guard let tr = track, tr\.local == nil, let model else \{ load\(t\); return \}/);
});

test('skärmtiden för ljud utan nät: räknas, stoppar och lämnas in med audio: true (som Android-appen)', () => {
  const s = fn(listen, 'save');
  assert.match(s, /let secs = local \? clock\.take\(now: started\.timeIntervalSince1970\) : 0/);
  assert.match(s, /let noAnswer: \(\(\) -> Void\)\? = local \? \{/, 'bara en nedladdad fil räknas i appen (en ström spelar inte utan nät)');
  assert.match(s, /PendingPositions\.shared\.post\(model, kind: kind, id: id, position: pos, duration: dur, speed: sp, noAnswer: noAnswer\)/);
  assert.match(s, /AudioDownloads\.shared\.notePosition\(kind, id, pos: pos, at: started, sent: data != nil\)/);
  assert.match(s, /OfflineScreen\.note\(model, ps\.screenTime\)/, 'svaret: skärmtidens status för nästa gång utan nät');
  assert.match(fn(listen, 'playedOffline'), /OfflineScreen\.played\(model, seconds: secs, play: play, audio: true\)[\s\S]*pause\(\)\s*model\.notice = OfflineScreen\.message\(g\)/);
  assert.match(fn(listen, 'startPlayback'), /if track\?\.local != nil, let model \{\s*let g = OfflineScreen\.gateNow\(model, audio: true\)/);
  // Tiden räknas när ljudet spelar (inte under paus), och varje uppspelning har ett eget id i kön
  assert.match(listen, /@Published private\(set\) var playing = false \{ didSet \{ clock\.playing\(playing, now: Date\(\)\.timeIntervalSince1970\) \} \}/);
  assert.match(fn(listen, 'begin'), /localPlay = UUID\(\)\.uuidString\s*clock = PlayClock\(\)/);
  // ScreenClock: ljud räknas bara när regeln gäller ljud (annars skulle en ljudbok äta filmtiden)
  assert.match(fn(offcore, 'addOffline'), /!audio \|\| c\.status\.audio/);
  assert.match(fn(off, 'played'), /PendingScreenTime\.shared\.record\(model, play: play, seconds: seconds, audio: audio, now: now\)/);
  assert.match(fn(off, 'played'), /ScreenClock\.gate\(c, now: now, audio: audio\)/);
  assert.match(fn(off, 'gateNow'), /ScreenClock\.gate\(load\(k\), now: Date\(\), audio: audio\)/);
});

test('Apple TV: ingen nedladdning av ljud (knapparna och listan bara på iPhone/iPad)', () => {
  const v = audio.indexOf('struct AudioDownloadButton');
  assert.ok(v > 0 && audio.lastIndexOf('#if os(iOS)', v) > audio.lastIndexOf('#endif', v), 'vyerna bara på iPhone/iPad');
  assert.match(listen, /#if os\(iOS\)\s*if model\.user\?\.canDownload != false \{ AudioDownloadButton/);
  assert.match(listen, /#if os\(iOS\)\s*downloadedSection\s*#endif/);
});

test('kontraktet (test/contracts/apps.json): iOS läser bokens offline-svar och avsnittets sida', () => {
  const ep = contract.endpoints;
  assert.equal(ep['GET /api/audiobooks/book/:bid/offline'].ios.svar, '@OfflineBook.ios');
  assert.deepEqual(ep['GET /api/audiobooks/book/:bid/offline'].ios.query, { a: 'mp3,aac,flac,alac' });
  assert.equal(ep['GET /api/podcasts/episodes/:eid'].ios.svar, '@Episode.ios');
  assert.deepEqual(contract.typer['OfflineBookFile.ios'].required, { id: 'integer', url: 'string:path?' });
  assert.ok(ep['POST /api/screentime/offline'].ios.body.entries.some((e) => e.audio === true), 'tid utan nät för ljud');
});
