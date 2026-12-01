// Android-appens nedladdade album (apps/automotive: OfflineAudio.kt, AlbumFetch i MusicOfflineCore.kt, Nedladdat i
// MainActivity.kt). Kotlin kompileras inte här: kärnan provas på JVM i app/src/test/.../MusicOfflineCoreTest.kt
// (delvisNedladdatAlbum), och det här är statiska kontroller av att appen använder den och att reglerna är Expo-appens
// (apps/expo/src/offlinecore.ts) och iPhone-appens (MusicOfflineCore.swift). Felet före: en låt som misslyckades i
// DownloadManager tog bort hela albumet, även de låtar som redan spelades från fil.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.join(import.meta.dirname, '..');
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');
const code = (s) => s.split('\n').map((l) => l.replace(/(^|[^:"])\/\/.*$/, '$1')).join('\n');
const KT = ['apps', 'automotive', 'app', 'src', 'main', 'java', 'net', 'braxhn', 'tv'];
const audio = code(read(...KT, 'OfflineAudio.kt'));
const core = code(read(...KT, 'MusicOfflineCore.kt'));
const fileCore = code(read(...KT, 'AudioDownloadCore.kt'));
const main = code(read(...KT, 'MainActivity.kt'));
const expo = read('apps', 'expo', 'src', 'offlinecore.ts');
const swift = read('apps', 'apple', 'Shared', 'MusicOfflineCore.swift');

/** Kroppen i en Kotlin-funktion (fram till nästa fun på samma nivå) */
function fn(src, name) {
  const i = src.search(new RegExp(`fun ${name}\\(`));
  assert.ok(i >= 0, `fun ${name} saknas`);
  const j = src.slice(i + 4).search(/\n {4}(?:(?:private|suspend|internal) )*fun |\n {4}\/\*\*|\n}\n/);
  return src.slice(i, j < 0 ? undefined : i + 4 + j);
}

test('kärnan: tre försök, sedan saknad – samma som Expo- och iPhone-appen', () => {
  assert.match(core, /object AlbumFetch \{[\s\S]*const val TRIES = 3\b/);
  assert.match(expo, /export const ALBUM_TRIES = 3;/);
  assert.match(swift, /static let tries = 3\b/);
  assert.match(fn(core, 'failed'), /it\.copy\(tries = it\.tries \+ 1, missing = it\.tries \+ 1 >= TRIES\)/);
  assert.match(fn(core, 'todo'), /!r\.files\[it\]\.done && !r\.files\[it\]\.missing/);
  assert.match(fn(core, 'kept'), /filterNot \{ it\.missing && !it\.done \}/);
  // Fälten är valfria, så att listor från äldre appversioner läses
  assert.match(fileCore, /val tries: Int = 0, val missing: Boolean = false\)/);
  const t = read('apps', 'automotive', 'app', 'src', 'test', 'java', 'net', 'braxhn', 'tv', 'MusicOfflineCoreTest.kt');
  assert.match(t, /@Test fun delvisNedladdatAlbum\(\)/);
});

test('en låt som misslyckas tar inte bort albumet: nytt försök med ny länk, sedan saknad och delvis nedladdat', () => {
  const p = fn(audio, 'poll');
  // Bara en bok stannar helt när en fil misslyckas
  assert.match(p, /if \(status == DownloadManager\.STATUS_FAILED\) \{\s*if \(!album\) throw ApiException\(str\(R\.string\.dl_failed\)\)\s*failed \+= i/);
  assert.match(p, /failed\.forEach \{ r = AlbumFetch\.failed\(r, it\) \}/);
  assert.match(p, /val next = relink\(p, waiting\)/);
  assert.match(p, /if \(AlbumFetch\.doneCount\(p\.record\) == 0\) throw ApiException\(str\(R\.string\.album_none_downloaded\)\)/);
  // Ett avbrutet "Försök igen" tar inte bort låtarna som redan fanns
  assert.match(p, /if \(!listed\) p\.record\.files\.forEach \{ File\(dir\(p\.scope\), it\.name\)\.delete\(\) \}/);
  const r = fn(audio, 'relink');
  assert.match(r, /Api\.get\("\/api\/music\/albums\/\$\{p\.record\.id\}\/offline", mapOf\("a" to AUDIO_CAPS\)\)/, 'nya länkar (kortlivad token)');
  assert.match(r, /catch \(e: ApiException\) \{[\s\S]*catch \(e: IOException\) \{ return null \}/, 'ApiException är en IOException: den fångas först');
  assert.match(r, /if \(u == null\) \{ r = AlbumFetch\.gone\(r, i\); continue \}/);
  // En saknad låt är inte klar och har ingen fil – albumet räknas ändå som nedladdat
  assert.match(fn(audio, 'finished'), /if \(it\.missing && !it\.done\) it else it\.copy\(done = true\)/);
  assert.match(fn(audio, 'complete'), /AlbumFetch\.kept\(r\)/);
});

test('appen avslutas mitt i ett album: bevakningen fortsätter, låtar utan nedladdning får en ny länk', () => {
  assert.match(fn(audio, 'init'), /pending\.toList\(\)\.forEach \{ p -> launch\(p\.scope, p\.record\.key\) \{ poll\(p\) \} \}/);
  const p = fn(audio, 'poll');
  assert.match(p, /val waiting = AlbumFetch\.todo\(p\.record\)\.filter \{ p\.dlIds\[it\] < 0 \}/);
  assert.match(p, /if \(!isPending\(p\)\) throw ApiException\(str\(R\.string\.dl_cancelled\)\)/, 'Ta bort stoppar även en låt som väntar på länk');
});

test('Nedladdat visar delvis nedladdade album med Försök igen', () => {
  const r = fn(audio, 'retryAlbum');
  assert.match(r, /AlbumFetch\.retry\(r\)/);
  assert.match(r, /launch\(sc, r\.key\) \{ poll\(p\) \}/);
  const dl = fn(main, 'DownloadsList');
  assert.match(dl, /if \(AlbumFetch\.partial\(r\)\) \{/);
  assert.match(dl, /tr\(R\.string\.album_partial, AlbumFetch\.doneCount\(r\), r\.files\.size\)/);
  assert.match(dl, /TextButton\(onClick = \{ AudioDownloads\.retryAlbum\(r\) \}\) \{ Text\(tr\(R\.string\.retry\)\) \}/);
  for (const f of ['values', 'values-sv']) assert.match(read('apps', 'automotive', 'app', 'src', 'main', 'res', f, 'strings.xml'), /name="album_partial">[^<]*%1\$d[^<]*%2\$d/);
});
