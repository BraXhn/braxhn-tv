// Sovtimern i Expo-appens ljudspelare (apps/expo/src/music.ts setAudioSleep/sleepStep, sleepcore.ts audioSleepEnd och
// sleepSwitched, knappen i screens/NowPlaying.tsx): som webbens ljudspelare (web/js/audio-extras.js) – 15–60 minuter
// eller när låten, kapitlet eller avsnittet tar slut, nedtoning de sista tio sekunderna, nedräkning sista minuten och
// sedan paus. Telefonens spelare och servern är låtsade (test/helpers/expo-loader.mjs, expo-fakes.mjs). Node 22.18+ läser
// TypeScript utan byggsteg; äldre Node hoppar över testerna.
process.env.TZ = 'Europe/Stockholm';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const skip = process.features?.typescript ? false : 'Node utan TypeScript-stöd';
let M = null, F = null, c = null;
if (!skip) {
  const { register } = await import('node:module');
  register('./helpers/expo-loader.mjs', import.meta.url);
  (await import('../apps/expo/src/i18n.ts')).setLangChoice('sv');
  F = await import('./helpers/expo-fakes.mjs');
  c = await import('../apps/expo/src/sleepcore.ts');
  M = await import('../apps/expo/src/music.ts');
}
const SRV = 'https://tv.example.com';
const tick = () => new Promise((r) => setTimeout(r, 5));
const BOOK = { id: 9, title: 'Boken', author: 'A', cover: false, duration: 7200, position: 3500, speed: 1, finished: false,
  chapters: [{ start: 0, end: 3600, title: 'Ett' }, { start: 3600, end: 7200, title: 'Två' }], files: [{ id: 1, offset: 0, duration: 7200, codec: 'mp3' }] };
async function routes(p) {
  let m;
  if (p === '/api/me/queue') return { ok: true, tracks: [], idx: -1 };
  if (/^\/api\/music\/tracks\/\d+\/play$/.test(p)) return { url: '/api/music/stream?t=x' };
  if (/^\/api\/music\/tracks\/\d+\/played$/.test(p)) return {};
  if ((m = /^\/api\/audiobooks\/book\/(\d+)\/play/.exec(p))) return { ...BOOK, id: +m[1], token: 'x', files: BOOK.files.map((f) => ({ ...f, url: `/api/audiobooks/files/${f.id}/stream?t=x` })) };
  if (/^\/api\/audiobooks\/book\/\d+\/progress$/.test(p)) return { ok: true };
  if (/^\/api\/audiobooks\/book\/\d+$/.test(p)) return BOOK;
  if (p === '/api/screentime') return { limited: false };
  throw new Error('okänd sökväg ' + p);
}
async function fresh() {
  M.setAudioSleep(0);
  M.reset(false); await tick();
  F.fsState.apiCalls.length = 0; F.audioState.reset();
  F.session.server = SRV; F.session.userId = 1;
  F.fsState.api = routes;
}
const song = (id) => ({ id, title: 'Låt ' + id, artist: 'A', album: 'C', albumId: 7, duration: 200, codec: 'mp3' });
const list = () => F.audioState.playlists.at(-1);
/** Musiken spelar på plats at (sekunder) – telefonen rapporterar läget */
async function playing(at = 0) {
  await M.playTracks([song(1), song(2)], 0);
  const l = list(); l.play(); l.at = at; l.status({ playing: true });
  return l;
}

test('audioSleepEnd: kapitlets slut i en bok med kapitel, annars längden (som webbens sleepLeft)', { skip }, () => {
  const ch = BOOK.chapters;
  assert.equal(c.audioSleepEnd(100, 200), 200);
  assert.equal(c.audioSleepEnd(100, 0), 0, 'okänd längd');
  assert.equal(c.audioSleepEnd(1000, 7200, ch), 3600, 'första kapitlet');
  assert.equal(c.audioSleepEnd(3600, 7200, ch), 7200, 'andra kapitlet börjar precis');
  assert.equal(c.audioSleepEnd(1000, 3000, ch), 3000, 'boken slutar före kapitlet');
  assert.equal(c.audioSleepEnd(1000, 0, ch), 3600, 'utan bokens längd: kapitlets slut');
  assert.equal(c.audioSleepEnd(1000, 7200, [{ start: 0, end: 3600 }]), 7200, 'ett enda kapitel räknas inte');
  assert.equal(c.audioSleepEnd(1000, 7200, [{ start: 0 }, { start: 3600 }]), 7200, 'kapitel utan slut');
  assert.equal(c.audioSleepEnd(1000, 7200, null), 7200);
  // Längden går in som dur i sleepTick: sekunder kvar som webben ((slut − plats) / hastighet)
  assert.equal(c.sleepTick({ until: 0, end: true }, { now: 0, pos: 3500, dur: c.audioSleepEnd(3500, 7200, ch), rate: 2, paused: false }).left, 50);
});

test('sleepSwitched: ett byte nära slutet pausar, Nästa mitt i låten gör det inte', { skip }, () => {
  const end = { until: 0, end: true };
  assert.equal(c.sleepSwitched(end, 'm0:1', 'm1:2', 0.6), true);
  assert.equal(c.sleepSwitched(end, 'm0:1', 'm1:2', c.SLEEP_SWITCH), true);
  assert.equal(c.sleepSwitched(end, 'm0:1', 'm1:2', 30), false, 'någon tryckte Nästa');
  assert.equal(c.sleepSwitched(end, 'm0:1', 'm0:1', 0.1), false, 'samma låt');
  assert.equal(c.sleepSwitched(end, null, 'm1:2', 0.1), false, 'inget förra steg');
  assert.equal(c.sleepSwitched({ until: 5, end: false }, 'm0:1', 'm1:2', 0.1), false, 'minuttimern bryr sig inte om byten');
  assert.equal(c.sleepSwitched(null, 'm0:1', 'm1:2', 0.1), false);
});

test('minuter: knappen visar minuterna, nedräkning sista minuten, nedtoning och paus', { skip }, async () => {
  await fresh();
  const l = await playing(10);
  const t0 = Date.now();
  M.setAudioSleep(15, t0);
  assert.deepEqual(M.audioSleep.get(), { on: true, end: false, label: 15, countdown: null, note: '' });
  M.sleepStep(t0 + 60e3);
  assert.equal(M.audioSleep.get().label, 14);
  M.sleepStep(t0 + 14 * 60e3 + 5e3);
  assert.equal(M.audioSleep.get().countdown, 55);
  assert.equal(M.audioSleep.get().label, 1);
  M.sleepStep(t0 + 15 * 60e3 - 5e3);
  assert.equal(l.volume, 0.5, 'halvvägs i nedtoningen');
  assert.equal(l.playing, true);
  M.sleepStep(t0 + 15 * 60e3);
  assert.equal(l.playing, false, 'pausad');
  assert.equal(M.nowPlaying.get().playing, false);
  assert.equal(l.volume, 1, 'volymen tillbaka');
  assert.deepEqual(M.audioSleep.get(), { on: false, end: false, label: null, countdown: null, note: 'Sovtimern pausade uppspelningen' });
  // Av: inget händer längre
  l.play(); M.sleepStep(t0 + 20 * 60e3);
  assert.equal(l.playing, true);
});

test('pausad: nedtoningen väntar, minuttimern går ut utan att något pausas eller sägs', { skip }, async () => {
  await fresh();
  const l = await playing(10);
  M.pause(); l.status({ playing: false });
  const t0 = Date.now();
  M.setAudioSleep(15, t0);
  M.sleepStep(t0 + 15 * 60e3 - 5e3);
  assert.equal(l.volume, 1);
  M.sleepStep(t0 + 15 * 60e3);
  assert.equal(M.audioSleep.get().on, false);
  assert.equal(M.audioSleep.get().note, '');
});

test('när låten tar slut: tonas ner mot låtens slut och pausar före nästa låt', { skip }, async () => {
  await fresh();
  const l = await playing(185);
  const t0 = Date.now();
  M.setAudioSleep('end', t0);
  assert.equal(M.audioSleep.get().label, 'end');
  M.sleepStep(t0);
  assert.equal(l.volume, 1, '15 s kvar: ingen nedtoning än');
  l.at = 195; l.status({ playing: true });
  M.sleepStep(t0 + 10e3);
  assert.ok(l.volume > 0.45 && l.volume <= 0.5, 'fem sekunder kvar: ' + l.volume);
  assert.equal(M.audioSleep.get().countdown, 5);
  l.at = 199.8; l.status({ playing: true });
  M.sleepStep(t0 + 15e3);
  assert.equal(l.playing, false);
  assert.equal(M.nowPlaying.get().idx, 0, 'kvar på låten');
  assert.equal(M.audioSleep.get().on, false);
});

test('när låten tar slut: telefonen hann gå vidare till nästa låt – pausar ändå, men inte efter Nästa mitt i låten', { skip }, async () => {
  await fresh();
  let l = await playing(199);
  const t0 = Date.now();
  M.setAudioSleep('end', t0);
  M.sleepStep(t0);
  l.go(1); l.status({ playing: true });
  assert.equal(M.nowPlaying.get().idx, 1);
  M.sleepStep(t0 + 250);
  assert.equal(l.playing, false, 'låten tog slut av sig själv');
  assert.equal(M.audioSleep.get().on, false);

  await fresh();
  l = await playing(50);
  M.setAudioSleep('end', t0);
  M.sleepStep(t0);
  M.next(); await tick();
  l = list(); l.status({ playing: true });
  M.sleepStep(t0 + 250);
  assert.equal(M.nowPlaying.get().idx, 1);
  assert.equal(M.audioSleep.get().on, true, 'timern väntar på slutet av den nya låten');
  assert.notEqual(l.playing, false);
});

test('ljudbok: när kapitlet tar slut, och krysset stänger av timern', { skip }, async () => {
  await fresh();
  await M.playBook(9);
  const p = F.audioState.players.at(-1);
  p.isLoaded = true; p.play();
  const st = (at) => p.listeners.forEach((fn) => fn({ isLoaded: true, playing: p.playing, isBuffering: false, currentTime: at, duration: 7200 }));
  st(3500); st(3500);
  assert.equal(M.nowPlaying.get().pos, 3500);
  const t0 = Date.now();
  M.setAudioSleep('end', t0);
  M.sleepStep(t0);
  assert.equal(p.volume ?? 1, 1);
  st(3595);
  M.sleepStep(t0 + 1);
  assert.ok(p.volume > 0.45 && p.volume <= 0.5, 'fem sekunder kvar av kapitlet: ' + p.volume);
  st(3599.8);
  M.sleepStep(t0 + 2);
  assert.equal(p.playing, false, 'pausad vid kapitlets slut');
  M.setAudioSleep(30, t0);
  await M.close();
  assert.equal(M.audioSleep.get().on, false, 'stängd spelare: ingen timer');
});

test('spelaren: månen med minuter eller slut, valen som i webben och nedräkningen', () => {
  const ui = fs.readFileSync(path.join(import.meta.dirname, '..', 'apps', 'expo', 'src', 'screens', 'NowPlaying.tsx'), 'utf8');
  assert.match(ui, /SLEEP_MINUTES\.map\(\(m\) => \(\{[^}]*t\('\{m\} minuter', \{ m \}\)[^}]*setAudioSleep\(m\)/);
  assert.match(ui, /t\('När \{what\} tar slut', \{ what \}\)[\s\S]{0,60}setAudioSleep\('end'\)/);
  assert.match(ui, /t\('Stäng av sovtimern'\), onPress: \(\) => setAudioSleep\(0\)/);
  assert.match(ui, /t\('Sovtimern pausar om \{v\} s', \{ v: sl\.countdown \}\)/);
  assert.match(ui, /music \? t\('låten'\) : np\.mode === 'book' \? t\('kapitlet'\) : t\('avsnittet'\)/);
});
