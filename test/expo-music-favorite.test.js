// Hjärtat (favorit) i Expo-appens helskärmsspelare (apps/expo/src/music.ts setFavorite, screens/NowPlaying.tsx): ändras
// direkt i kön, sparas på servern som webbens hjärta (POST /api/music/tracks/:id/favorite med { on }) och blir som förut
// igen när det inte gick att spara. Telefonens spelare och servern är låtsade (test/helpers/expo-fakes.mjs).
process.env.TZ = 'Europe/Stockholm';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const skip = process.features?.typescript ? false : 'Node utan TypeScript-stöd';
let M = null, F = null;
if (!skip) {
  const { register } = await import('node:module');
  register('./helpers/expo-loader.mjs', import.meta.url);
  (await import('../apps/expo/src/i18n.ts')).setLangChoice('sv');
  F = await import('./helpers/expo-fakes.mjs');
  M = await import('../apps/expo/src/music.ts');
}
const srv = { down: false, favs: [] };
async function routes(p, o) {
  let m;
  if (p === '/api/me/queue') return { ok: true, tracks: [], idx: -1 };
  if (/^\/api\/music\/tracks\/\d+\/play$/.test(p)) return { url: '/api/music/stream?t=x' };
  if (/^\/api\/music\/tracks\/\d+\/played$/.test(p)) return {};
  if ((m = /^\/api\/music\/tracks\/(\d+)\/favorite$/.exec(p))) {
    if (srv.down) throw new F.ApiError('Kunde inte ansluta', 0);
    srv.favs.push([+m[1], o.method, o.body]); return { ok: true };
  }
  throw new Error('okänd sökväg ' + p);
}
const song = (id, favorite) => ({ id, title: 'Låt ' + id, artist: 'A', album: 'C', albumId: 7, duration: 200, codec: 'mp3', favorite });

test('hjärtat: ändras direkt i kön och sparas på servern; samma låt två gånger i kön får samma hjärta', { skip }, async () => {
  M.reset(false);
  F.session.server = 'https://tv.example.com'; F.session.userId = 1; F.fsState.api = routes;
  await M.playTracks([song(1, false), song(2, true), song(1, false)], 0);
  const p = M.setFavorite(1, true);
  assert.deepEqual(M.nowPlaying.get().queue.map((x) => x.favorite), [true, true, true], 'direkt, innan servern svarat');
  await p;
  assert.deepEqual(srv.favs.at(-1), [1, 'POST', { on: true }]);
  await M.setFavorite(2, false);
  assert.deepEqual(srv.favs.at(-1), [2, 'POST', { on: false }]);
  assert.equal(M.currentTrack().favorite, true);
  assert.equal(M.nowPlaying.get().queue[1].favorite, false);
  // Utan nät: som förut igen, och felet kommer fram till spelaren
  srv.down = true;
  await assert.rejects(M.setFavorite(1, false), /Kunde inte ansluta/);
  assert.equal(M.currentTrack().favorite, true);
  // En låt som inte ligger i kön sparas ändå (kön ändras inte)
  srv.down = false;
  const before = M.nowPlaying.get().queue;
  await M.setFavorite(99, true);
  assert.equal(M.nowPlaying.get().queue, before);
  assert.deepEqual(srv.favs.at(-1), [99, 'POST', { on: true }]);
  M.reset(false);
});

test('spelaren: hjärtat vid låtens namn, bara för musik', () => {
  const ui = fs.readFileSync(path.join(import.meta.dirname, '..', 'apps', 'expo', 'src', 'screens', 'NowPlaying.tsx'), 'utf8');
  assert.match(ui, /\{music && cur \? \(\s*<Pressable onPress=\{\(\) => \{ setFavNote\(''\); setFavorite\(cur\.id, !cur\.favorite\)/);
  assert.match(ui, /accessibilityLabel=\{t\('Favorit: \{title\}', \{ title: cur\.title \}\)\} accessibilityState=\{\{ selected: !!cur\.favorite \}\}/);
});
