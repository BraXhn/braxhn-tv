// Nedladdad musik i iPhone/iPad-appen (apps/apple/Shared/MusicOfflineCore.swift, AudioDownloads i OfflineAudio.swift,
// PendingListens och raden i Nedladdat i MusicOffline.swift, MusicPlayer i Music.swift). Swift kompileras inte här: kärnan
// provas med XCTest i apps/apple/Tests/MusicOfflineCoreTests.swift (målet CoreTests i apple.yml), och det här är
// statiska kontroller av att reglerna är Expo-appens (apps/expo/src/offlinecore.ts, music.ts) och serverns
// (POST /api/music/plays i server/routes/music.js), och att appen använder dem: Ladda ner albumet, Musik i Nedladdat,
// filen före strömmen i samma kö (även när bara en del av albumet är klar), nästa nedladdade låt utan nät, lyssningar
// utan nät och skärmtiden för nedladdad musik. Felet före: iPhone-appen kunde inte ladda ner musik, och utan nät
// stannade musiken efter tre låtar som inte gick att hämta.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.join(import.meta.dirname, '..');
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');
const exists = (...p) => fs.existsSync(path.join(ROOT, ...p));
// Kommentarer bort, så att en regel som bara står i en kommentar inte räknas
const code = (s) => s.split('\n').map((l) => l.replace(/(^|[^:"])\/\/.*$/, '$1')).join('\n');
const SH = ['apps', 'apple', 'Shared'];
const coreRaw = exists(...SH, 'MusicOfflineCore.swift') ? read(...SH, 'MusicOfflineCore.swift') : '';
const core = code(coreRaw);
const audioCore = code(read(...SH, 'AudioOfflineCore.swift'));
const audio = code(read(...SH, 'OfflineAudio.swift'));
const glueRaw = exists(...SH, 'MusicOffline.swift') ? read(...SH, 'MusicOffline.swift') : '';
const glue = code(glueRaw);
const music = code(read(...SH, 'Music.swift'));
const off = code(read(...SH, 'Offline.swift'));
const listen = code(read(...SH, 'Listen.swift'));
const strings = read(...SH, 'Resources', 'en.lproj', 'Localizable.strings');
const expo = read('apps', 'expo', 'src', 'offlinecore.ts');
const expoMusic = read('apps', 'expo', 'src', 'music.ts');
const server = read('server', 'routes', 'music.js');
const contract = JSON.parse(read('test', 'contracts', 'apps.json'));
const player = music.slice(music.indexOf('final class MusicPlayer'), music.indexOf('// MARK: - Vyer'));

/** Kroppen i en Swift-funktion (fram till nästa func på samma nivå) */
function fn(src, name) {
  const i = src.indexOf(`func ${name}(`);
  assert.ok(i >= 0, `func ${name} saknas`);
  const rest = src.slice(i + 5);
  const j = rest.search(/\n {4}(?:(?:private|fileprivate|static|mutating|@discardableResult) )*func |\n {4}\/\/ MARK|\n}\n/);
  return src.slice(i, j < 0 ? undefined : i + 5 + j);
}

/** En typ i filen (fram till nästa typ på översta nivån) */
function block(src, head) {
  const i = src.indexOf(head);
  assert.ok(i >= 0, `${head} saknas`);
  const j = src.slice(i + head.length).search(/\n(?:enum|struct|final class|class|extension) /);
  return src.slice(i, j < 0 ? undefined : i + head.length + j);
}

test('MusicOfflineCore.swift är en ren kärna (bara Foundation) och provas med XCTest i CoreTests', () => {
  assert.ok(coreRaw, 'apps/apple/Shared/MusicOfflineCore.swift finns');
  assert.deepEqual([...coreRaw.matchAll(/^import (\w+)/gm)].map((m) => m[1]), ['Foundation']);
  for (const bad of ['AVPlayer', 'AppModel', 'URLSession', 'UserDefaults', 'FileManager', 'SwiftUI', 'AudioDownloads']) assert.ok(!core.includes(bad), `kärnan använder ${bad}`);
  const yml = read('apps', 'apple', 'project.yml');
  const ct = yml.slice(yml.indexOf('CoreTests:'));
  // Kärnan bygger på bokens post (AudioOfflineCore.swift), som bygger på ProgressQueue (OfflineCore.swift)
  for (const f of ['MusicOfflineCore.swift', 'AudioOfflineCore.swift', 'OfflineCore.swift']) assert.ok(ct.includes(`- path: Shared/${f}`), `${f} i CoreTests`);
  const tests = read('apps', 'apple', 'Tests', 'MusicOfflineCoreTests.swift');
  assert.match(tests, /final class MusicOfflineCoreTests: XCTestCase/);
  for (const f of ['testAlbumetEnFilPerLatMedEgenNyckel', 'testLatensFilBaraKlaraAvenUnderNedladdning', 'testKonUtanNatNastaNedladdadeLat',
    'testLyssningarUtanNat', 'testLyssningarHogst60DygnGamla', 'testSkarmtidenForNedladdadMusik', 'testDelvisNedladdatAlbum']) assert.match(tests, new RegExp(`func ${f}\\(\\)`));
});

test('albumet: egen nyckel och märkning, en fil per låt (högst 500) med låtens uppgifter, som Expo-appens albumEntry', () => {
  assert.match(audioCore, /\(kind == ProgressQueue\.book \? "b" : kind == AudioKind\.album \? "a" : "p"\) \+ String\(id\)/);
  assert.match(expo, /kind === 'album' \? 'a'/);
  assert.match(block(audioCore, 'enum AudioTag'), /k == "b" \|\| k == "p" \|\| k == "a"/);
  assert.match(block(audioCore, 'enum AudioAccess'), /if r\.isAlbum \{ return "\/api\/music\/albums\/\\\(r\.id\)" \}/);
  assert.match(expo, /accessPath[\s\S]{0,400}\/api\/music\/albums\//);
  // Fälten som behövs för kön utan nät, valfria så att äldre audio.json avkodas
  const f = block(audioCore, 'struct AudioFile');
  for (const k of ['title: String', 'artist: String', 'track: Int', 'disc: Int', 'gain: Double', 'peak: Double']) assert.match(f, new RegExp(`var ${k}\\? = nil`), k);
  assert.match(block(audioCore, 'struct AudioRecord'), /var year: Int\? = nil/);
  const p = fn(core, 'plan');
  assert.match(core, /static let maxTracks = 500\b/);
  assert.match(expo, /a\.tracks\.slice\(0, 500\)/);
  assert.match(p, /guard !src\.isEmpty else \{ return nil \}/);
  assert.match(p, /artist: t\.artist \?\? a\.artist/, 'låten utan artist får albumets (som Expo-appen)');
  assert.match(expo, /artist: t\.artist \?\? a\.artist \?\? null/);
  assert.match(p, /let dur = \(a\.duration \?\? 0\) > 0 \? \(a\.duration \?\? 0\) : sum/, 'utan längd: låtarnas sammanlagda');
  assert.match(p, /urls: src\.map \{ \$0\.url \}/);
  // Låtarna som musikspelarens kö (Expo: albumTracks)
  assert.match(fn(core, 'tracks'), /guard r\.isAlbum else \{ return \[\] \}/);
  assert.match(glue, /extension MTrack \{[\s\S]*self\.init\(id: t\.id, title: t\.title/);
});

test('låtens fil: bara klara filer i album, även medan resten av albumet laddas ner (Expo: trackFile)', () => {
  const fname = fn(core, 'fileName');
  assert.match(fname, /for r in list where r\.isAlbum/);
  assert.match(fname, /\$0\.id == trackId && !\$0\.name\.isEmpty/);
  assert.match(expo, /e\.files\.find\(\(x\) => x\.id === trackId && x\.done\)/);
  // Appen: klara album och de som laddas ner (namnen i pending), och filen måste finnas
  const lt = fn(audio, 'localTrack');
  assert.match(lt, /MusicLocal\.fileName\(albums \+ partialAlbums\(\), trackId: id\)/);
  assert.match(lt, /FileManager\.default\.fileExists\(atPath: u\.path\)/);
  assert.match(fn(audio, 'partialAlbums'), /p\.scope == sc && p\.record\.isAlbum && !records\.contains \{ \$0\.key == p\.record\.key \}/, 'ett album i listan (Försök igen) visas en gång');
  assert.match(fn(audio, 'partialAlbums'), /MusicDownload\.withNames\(\$0\.record, \$0\.names\)/);
  // Filerna får ändelse efter svarets typ (AudioExt) – samma väg som böckerna
  assert.match(fn(off, 'audioFinished'), /let name = AudioExt\.name\(key: a\.key, index: a\.index, mime: task\.response\?\.mimeType\)/);
});

test('en låt som misslyckas tar inte bort albumet: ny länk, tre försök, sedan delvis nedladdat med Försök igen (Expo: trackFailed, retryAlbum)', () => {
  const af = block(core, 'enum AlbumFetch');
  assert.match(af, /static let tries = 3\b/);
  assert.match(expo, /export const ALBUM_TRIES = 3;/);
  assert.match(fn(af, 'failed'), /let n = \(f\.tries \?\? 0\) \+ 1\s*f\.tries = n\s*f\.missing = n >= tries/);
  assert.match(fn(af, 'todo'), /r\.files\[\$0\]\.name\.isEmpty && r\.files\[\$0\]\.missing != true/);
  // Valfria fält: äldre audio.json avkodas
  const f = block(audioCore, 'struct AudioFile');
  assert.match(f, /var tries: Int\? = nil/); assert.match(f, /var missing: Bool\? = nil/);
  // Appen: bara boken tas bort helt; albumets låt får en ny länk eller saknas
  const ff = fn(audio, 'fileFailed');
  assert.match(ff, /guard p\.record\.isAlbum else \{/);
  assert.match(ff, /p\.record = AlbumFetch\.failed\(p\.record, t\.index\)/);
  assert.match(ff, /if AlbumFetch\.todo\(p\.record\)\.contains\(t\.index\) \{ relink\(pid, \[t\.index\]\) \} else \{ settle\(pid\) \}/);
  const rl = fn(audio, 'relink');
  assert.match(rl, /model\.get\("\/api\/music\/albums\/\\\(p\.record\.id\)\/offline", \[URLQueryItem\(name: "a", value: AudioDownloads\.caps\)\]\)/, 'nya länkar (kortlivad token)');
  assert.match(rl, /guard let model, scope == p\.scope, !relinking\.contains\(pid\) else \{ waiting\[pid\] = all; return \}/, 'bara med profilens egen token');
  assert.match(rl, /for i in want where links\[i\] == nil \{ q\.record = AlbumFetch\.gone\(q\.record, i\) \}/);
  assert.match(fn(audio, 'online'), /for pid in Array\(waiting\.keys\) where pending\[pid\]\?\.scope == sc \{ relink\(pid, \[\]\) \}/, 'låtar som väntade på nät');
  const se = fn(audio, 'settle');
  assert.match(se, /if p\.record\.isAlbum && AlbumFetch\.doneCount\(p\.record\) == 0 \{/, 'inget alls: tas bort med ett besked');
  assert.match(fn(audio, 'complete'), /AlbumFetch\.kept\(r\)/, 'en saknad låt har ingen fil');
  // Ett avbrutet Försök igen tar inte bort låtarna som albumet i listan redan har
  assert.match(fn(audio, 'drop'), /for n in p\.names where !n\.isEmpty && !listed\.contains\(n\)/);
  // Nedladdat: delvis nedladdat och Försök igen
  assert.match(fn(audio, 'retryAlbum'), /relink\(pid, AlbumFetch\.todo\(next\)\)/);
  assert.match(off, /onRetry: \{ audio\.retryAlbum\(r\) \}/);
  const row = block(glue, 'struct AlbumDownloadRow');
  assert.match(row, /let partial = progress == nil && AlbumFetch\.partial\(record\)/);
  assert.match(row, /Text\("Delvis nedladdat: \\\(AlbumFetch\.doneCount\(record\)\) av \\\(tracks\.count\) låtar"\)/);
  assert.match(row, /if partial, let onRetry \{\s*Button\("Försök igen", action: onRetry\)\.buttonStyle\(\.borderless\)/);
  for (const k of ['Delvis nedladdat: %lld av %lld låtar', 'Ingen låt i %@ gick att ladda ner. Försök igen senare.']) assert.ok(strings.includes(`"${k}" = "`), `engelsk text saknas: ${k}`);
});

test('appen avslutas mitt i ett album: de klara låtarna finns kvar och resten får nya länkar (findLost)', () => {
  const fl = fn(audio, 'findLost');
  assert.match(fl, /if p\.record\.isAlbum \{\s*let lost = AlbumFetch\.todo\(p\.record\)\.filter \{ !liveFiles\.contains/);
  assert.match(fl, /if !lost\.isEmpty \{ s\.relink\(p\.id, lost\) \} else \{ s\.settle\(p\.id\) \}/);
  assert.match(fl, /else if !live\.contains\(p\.id\) && p\.names\.contains\(where: \{ \$0\.isEmpty \}\) \{ s\.drop\(p\) \}/, 'en bok tas bort som förut');
  assert.ok(!/dropLost/.test(audio), 'inget tar bort ett album för att appen avslutades');
  // Ett album som sparats av en äldre version: de klara låtarna i record.files
  assert.match(audio, /for \(k, v\) in pending where v\.record\.isAlbum \{ pending\[k\]\?\.record = MusicDownload\.withNames\(v\.record, v\.names\) \}/);
});

test('nedladdningen: GET /api/music/albums/:id/offline med enhetens ljudformat, omslaget sparas och kontrollen mot servern', () => {
  const d = fn(audio, 'downloadAlbum');
  assert.match(d, /start\(AudioKind\.album, id, model\)/);
  assert.match(d, /model\.get\("\/api\/music\/albums\/\\\(id\)\/offline", \[URLQueryItem\(name: "a", value: AudioDownloads\.caps\)\]\)/);
  assert.match(d, /MusicDownload\.plan\(a\)/);
  assert.match(server, /route\('GET', '\/api\/music\/albums\/:aid\/offline'[\s\S]{0,120}if \(!canDownload\(c\.user\.id\)\) return fail\(c\.res, 403/, 'servern kräver rätten att ladda ner');
  assert.match(fn(audio, 'start'), /guard model\.user\?\.canDownload != false else/);
  assert.match(fn(audio, 'saveArt'), /if r\.isAlbum \{ path = "\/api\/music\/cover\/\\\(r\.id\)" \}/);
  assert.match(fn(audio, 'online'), /if r\.isAlbum \{ let _: MAlbumDetail = try await model\.get\(AudioAccess\.checkPath\(r\)\) \}/);
});

test('albumsidan har Ladda ner albumet (bara iPhone/iPad, bara med rätten) och Nedladdat har Musik', () => {
  const av = music.slice(music.indexOf('struct AlbumView'), music.indexOf('struct MiniPlayer'));
  assert.match(av, /#if os\(iOS\)\s*if model\.user\?\.canDownload != false \{ AudioDownloadButton\(kind: AudioKind\.album, id: album\.id, episode: nil\) \}\s*#endif/);
  const btn = audio.slice(audio.indexOf('struct AudioDownloadButton'), audio.indexOf('struct AudioDownloadRow'));
  assert.match(btn, /if kind == AudioKind\.album \{ dl\.downloadAlbum\(id, model: model\) \}/);
  assert.match(btn, /Label\("Ladda ner albumet", systemImage: "arrow\.down\.circle"\)/);
  // Nedladdat: böcker och poddar för sig, albumen under Musik (även de som laddas ner, med förloppet)
  const dv = off.slice(off.indexOf('struct DownloadsView'));
  assert.match(dv, /Section\("Ljudböcker och poddar"\) \{\s*ForEach\(audio\.spoken/);
  assert.match(dv, /let albums = audio\.albums \+ audio\.partialAlbums\(\)/);
  assert.match(dv, /Section\("Musik"\) \{[\s\S]{0,120}ForEach\(albums, id: \\\.key\) \{ r in\s*AlbumDownloadRow\(record: r, progress:/);
  assert.match(dv, /for r in list \{ audio\.remove\(r\) \}/);
  assert.match(listen, /ForEach\(dl\.spoken, id: \\\.key\) \{ AudioDownloadRow\(record: \$0\) \}/, 'Lyssna visar inte albumen');
  // Raden spelar albumet i musikspelarens kö
  assert.match(glue, /MusicPlayer\.shared\.play\(tracks, at: 0, model: model\)/);
  const v = glueRaw.indexOf('struct AlbumDownloadRow');
  assert.ok(v > 0 && glueRaw.lastIndexOf('#if os(iOS)', v) > glueRaw.lastIndexOf('#endif', v), 'raden bara på iPhone/iPad');
  for (const k of ['Ladda ner albumet', 'Albumet har inga låtar att ladda ner.', 'Ingen kontakt med servern – spelar nästa nedladdade låt.',
    'Ingen kontakt med servern – bara nedladdade låtar spelas utan nät.', 'Musik']) assert.ok(strings.includes(`"${k}" = "`), `engelsk text saknas: ${k}`);
});

test('spelaren: nedladdad låt spelas från filen i samma kö, även förladdad (Expo: trackUrl)', () => {
  const tu = fn(player, 'trackURL');
  assert.ok(tu.indexOf('AudioDownloads.shared.localTrack(id)') >= 0 && tu.indexOf('AudioDownloads.shared.localTrack(id)') < tu.indexOf('/play"'), 'filen före strömmen');
  assert.match(expoMusic, /const local = off\.localTrack\(id\); \/\/ nedladdad/);
  // Förladdningen går genom trackURL: nästa nedladdade låt ligger klar som fil
  assert.match(fn(player, 'preloadIfDue'), /self\.trackURL\(t\.id, model: model\)/);
  assert.match(fn(player, 'attach'), /currentLocal = \(item\.asset as\? AVURLAsset\)\?\.url\.isFileURL \?\? false/);
});

test('utan nät: kön går till nästa nedladdade låt, finns ingen stannar musiken med en förklaring (Expo: nextLocalIndex)', () => {
  const ni = fn(core, 'nextIndex');
  assert.match(ni, /guard from >= 0, from < n else \{ return nil \}/);
  assert.match(ni, /if i >= n && !repeating \{ return nil \}\s*if isLocal\(ids\[i % n\]\) \{ return i % n \}/);
  assert.match(expo, /if \(i >= n && !repeat\) return -1;\s*if \(isLocal\(ids\[i % n\]\)\) return i % n;/);
  const l = fn(player, 'load');
  assert.match(l, /if \(error as\? APIError\)\?\.status \?\? 0 == 0 \{/, 'bara när servern inte svarar (status 0)');
  assert.match(l, /MusicLocal\.nextIndex\(queue\.map\(\\\.id\), from: i, repeating: repeating, isLocal: \{ AudioDownloads\.shared\.localTrack\(\$0\) != nil \}\), n != i/);
  assert.match(l, /Task \{ await load\(n\) \}/);
  assert.match(l, /halt\(L\("Ingen kontakt med servern – bara nedladdade låtar spelas utan nät\."\), clear: true\)/);
  assert.match(expoMusic, /Ingen kontakt med servern – bara nedladdade låtar spelas utan nät\./);
  // halt: det som låg i spelaren tas bort, så att Spela laddar låten på index igen
  assert.match(fn(player, 'halt'), /if clear \{ player\.removeAllItems\(\); currentItem = nil; currentLocal = false \}/);
});

test('lyssningar utan nät: sparas när /played inte svarar och lämnas in med POST /api/music/plays (Expo: addListen, listenRequest, ackListens)', () => {
  // Samma gränser som Expo-appen och servern
  assert.match(core, /static let keep = 2000\b/); assert.match(core, /static let sendMax = 200\b/);
  assert.match(expo, /LISTEN_KEEP = 2000, LISTEN_SEND_MAX = 200/);
  assert.match(core, /static let same: Int64 = 30\b/); assert.match(expo, /Math\.abs\(x\.at - ts\) < 30/);
  assert.match(core, /static let maxAge: Int64 = 60 \* 86400\b/);
  assert.match(server, /if \(!\(id > 0\) \|\| !\(ts > at - 60 \* 86400\)/, 'servern tar inte emot lyssningar äldre än 60 dygn');
  assert.match(fn(core, 'prune'), /\$0\.at > now - maxAge/);
  assert.match(fn(core, 'body'), /\["plays": sent\.map \{ \["id": \$0\.id, "at": \$0\.at\]/);
  assert.match(fn(core, 'ack'), /guard \(200\.\.<300\)\.contains\(status\) else \{ return list \}/);
  // Spelaren: /played när låten startar; utan svar och nedladdad: sparas med starttiden
  const pl = fn(player, 'played');
  assert.match(pl, /let at = Date\(\)/);
  assert.match(pl, /try await model\.post\("\/api\/music\/tracks\/\\\(id\)\/played"\)\s*PendingListens\.shared\.flush\(model\)/);
  assert.match(pl, /guard \(error as\? APIError\)\?\.status \?\? 0 == 0, !isCancellation\(error\), AudioDownloads\.shared\.localTrack\(id\) != nil else \{ return \}\s*PendingListens\.shared\.add\(model, id: id, at: at\)/);
  assert.match(fn(player, 'load'), /played\(t\.id\)/);
  assert.match(fn(player, 'take'), /if play \{ played\(p\.id\) \}/);
  // Kön per server och profil, skickas på samma ställen som positionerna och före utloggningen
  const pq = block(glue, 'final class PendingListens');
  assert.match(pq, /LoginPrint\.scope\(server: model\.server, token: model\.token\)/);
  assert.match(fn(pq, 'flushNow'), /model\.post\("\/api\/music\/plays", ListenLog\.body\(sent\)\)/);
  assert.match(fn(pq, 'flushNow'), /ListenLog\.ack\(before, sent: sent, status: status\)/);
  assert.match(fn(pq, 'flushNow'), /ListenLog\.prune\(load\(sc\), now:/);
  assert.match(fn(off, 'flush'), /if let m = model \{ PendingListens\.shared\.flush\(m\) \}/);
  assert.match(fn(off, 'signOut'), /await PendingListens\.shared\.flushNow\(model\)\s*await PendingScreenTime\.shared\.flushNow\(model\)/);
});

test('skärmtiden: nedladdad musik räknas som ljud i appen och stoppar när tiden är slut (som böckerna, OfflineScreen)', () => {
  const c = block(core, 'struct LocalListenClock');
  assert.match(c, /static let every: Double = 15\b/);
  assert.match(expoMusic, /now - LM\.beat < 15000/, 'Expo-appen räknar också var 15:e sekund');
  assert.match(c, /guard flush \|\| now - from >= Self\.every else \{ return nil \}/);
  const cl = fn(player, 'countLocal');
  assert.match(cl, /localClock\.step\(on: playing && currentLocal, now: Date\(\)\.timeIntervalSince1970, flush: flush\)/);
  assert.match(cl, /OfflineScreen\.played\(model, seconds: s, play: localPlay, audio: true\)/);
  assert.match(cl, /PendingScreenTime\.shared\.flush\(model\)/);
  assert.match(cl, /if !g\.allowed, playing, currentLocal \{ halt\(OfflineScreen\.message\(g\), clear: false\) \}/);
  assert.match(player, /@Published private\(set\) var playing = false \{ didSet \{ if playing != oldValue \{ countLocal\(flush: !playing\) \} \} \}/, 'paus och stopp räknar det som är kvar');
  assert.match(fn(player, 'tick'), /countLocal\(\)/);
  // Innan en nedladdad låt startar: senaste status och appens räkning, servern frågas när den säger nej
  const la = fn(player, 'localAllowed');
  assert.match(la, /var g = OfflineScreen\.gateNow\(model, audio: true\)\s*if !g\.allowed, await OfflineScreen\.refresh\(model\) \{ g = OfflineScreen\.gateNow\(model, audio: true\) \}/);
  assert.match(la, /if !g\.allowed \{ halt\(OfflineScreen\.message\(g\), clear: clear\) \}/);
  assert.match(fn(player, 'load'), /if url\.isFileURL, !\(await localAllowed\(gen\)\) \{ return \}/);
  assert.match(fn(player, 'resume'), /if currentLocal \{[\s\S]*guard await localAllowed\(gen, clear: false\)/);
  // Samma regel som böckerna: ljud räknas bara när profilens regel gäller ljud
  assert.match(fn(code(read(...SH, 'OfflineCore.swift')), 'addOffline'), /!audio \|\| c\.status\.audio/);
});

test('kontraktet (test/contracts/apps.json): iOS läser albumets offline-svar och lämnar in lyssningar', () => {
  const ep = contract.endpoints;
  const o = ep['GET /api/music/albums/:aid/offline']?.ios;
  assert.ok(o, 'GET /api/music/albums/:aid/offline finns för iOS');
  assert.equal(o.svar, '@OfflineAlbum.ios');
  assert.deepEqual(o.query, { a: 'mp3,aac,flac,alac' });
  assert.match(audio, /static let caps = "mp3,aac,flac,alac"/);
  assert.deepEqual(contract.typer['OfflineAlbumTrack.ios'].required, { id: 'integer', title: 'string', url: 'string:path?' });
  // Swift: de obligatoriska fälten är de som inte är valfria i OfflineAlbum/OfflineAlbumTrack
  for (const [t, typ] of [['OfflineAlbum', 'OfflineAlbum.ios'], ['OfflineAlbumTrack', 'OfflineAlbumTrack.ios']]) {
    const body = /struct \w+: Decodable \{([\s\S]*?)\n\}/.exec(block(core, `struct ${t}: Decodable`))?.[1] || '';
    const req = [...body.matchAll(/let (\w+): [\w[\]]+(?!\?)\s*$/gm)].map((m) => m[1]).sort();
    assert.deepEqual(req, Object.keys(contract.typer[typ].required).sort(), `${t}: obligatoriska fält`);
  }
  const p = ep['POST /api/music/plays']?.ios;
  assert.ok(p, 'POST /api/music/plays finns för iOS');
  assert.deepEqual(Object.keys(p.body.plays[0]).sort(), ['at', 'id']);
  assert.equal(p.svar, null);
  for (const e of [o, p]) {
    const [, file, line] = /apps\/apple\/Shared\/(\w+\.swift):(\d+)/.exec(e.källa);
    assert.match(read(...SH, file).split('\n')[+line - 1], /\/api\/music\/(albums\/\\\(id\)\/offline|plays)/, `${file}:${line} pekar på anropet`);
  }
});
