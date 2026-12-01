// Blanda en serie (server/serieshuffle.js, GET /api/items/:id/shuffle och ?shuffle= på /api/items/:id): avsnitten
// kommer i slumpad ordning, alla en gång och utan upprepning, nästa avsnitt (nextId/nextEpisode) följer blandningen,
// säsongen kan blandas för sig, barnprofilens åldersgräns gäller och framsteg från Blanda rubbar inte Fortsätt titta.
// Titlarna läggs direkt i databasen (filerna finns inte). Kräver ffmpeg som övriga servertester.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { freePort } from './helpers/port.js';
import { order, parseKey } from '../server/shufflecore.js';

const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'bxtv-mix-'));
const MEDIA = path.join(ROOT, 'media'), CONFIG = path.join(ROOT, 'config');
const PORT = await freePort();
const B = `http://127.0.0.1:${PORT}`;
const PW = 'Testlösen-2026!';
let srv, admin = '', kid = '';
const S = {};
const NOW = Math.floor(Date.now() / 1000);

async function req(p, { method = 'GET', body, tok = admin } = {}) {
  const h = {};
  if (tok) h.authorization = 'Bearer ' + tok;
  if (body) h['content-type'] = 'application/json';
  const r = await fetch(B + p, { method, headers: h, body: body ? JSON.stringify(body) : undefined });
  const ct = r.headers.get('content-type') || '';
  return { status: r.status, data: ct.includes('json') ? await r.json() : await r.text() };
}
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const login = async (name, password) => (await req('/api/login', { method: 'POST', body: { name, password, app: true }, tok: '' })).data.token;
/** Följ nextId från första avsnittet i en blandning till slutet: avsnittens id i spelordning */
async function chain(start, tok = admin) {
  const out = [start.play.id];
  for (let i = 0; i < 100; i++) {
    const r = await req(`/api/items/${out.at(-1)}?shuffle=${start.shuffle}`, { tok });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.shuffle, start.shuffle, 'nyckeln följer med i svaret');
    if (r.data.nextId == null) { assert.equal(r.data.nextEpisode ?? null, null); return out; }
    assert.equal(r.data.nextEpisode?.id, r.data.nextId, 'kortet visar samma avsnitt som nextId');
    out.push(r.data.nextId);
  }
  throw new Error('blandningen tog aldrig slut');
}

before(async () => {
  if (!hasFfmpeg) return;
  fs.mkdirSync(MEDIA, { recursive: true });
  srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'server/index.js'], {
    env: { ...process.env, PORT: String(PORT), CONFIG_DIR: CONFIG, MEDIA_ROOT: MEDIA, TRANSCODE_DIR: path.join(ROOT, 'tc'), HTTPS_PORT: String(PORT + 1), TMDB_API_KEY: '', WATCH_FILES: '0', SCAN_INTERVAL: '0' },
    stdio: ['ignore', 'inherit', 'inherit']
  });
  for (let i = 0; i < 50; i++) { try { await fetch(B + '/api/health'); break; } catch { await sleep(200); } }
});
after(() => { srv?.kill(); fs.rmSync(ROOT, { recursive: true, force: true }); });
const t = (name, fn) => test(name, { skip: !hasFfmpeg && 'ffmpeg saknas' }, fn);

test('ordningen: varje avsnitt en gång, samma frö ger samma ordning, olika frön olika', () => {
  const ids = Array.from({ length: 40 }, (_, i) => 100 + i);
  const a = order(ids, 12345), b = order(ids, 12345), c = order(ids, 777);
  assert.deepEqual([...a].sort((x, y) => x - y), ids, 'alla avsnitt, inga dubbletter');
  assert.deepEqual(a, b);
  assert.notDeepEqual(a, ids, 'inte vanlig ordning');
  assert.notDeepEqual(a, c);
  // Jämn spridning: första platsen hamnar inte alltid på samma avsnitt
  const first = new Set(Array.from({ length: 200 }, (_, s) => order(ids, s + 1)[0]));
  assert.ok(first.size > 20, `första avsnittet varierar (${first.size} olika)`);
  assert.deepEqual(parseKey('123.2'), { seed: 123, season: 2 });
  for (const bad of ['', 'x', '0', '1.2.3', "1; DROP TABLE", '99999999999']) assert.equal(parseKey(bad), null, bad);
});

t('förberedelse: serie med två säsonger och specialavsnitt, barnprofil', async () => {
  assert.equal((await req('/api/setup', { method: 'POST', body: { name: 'admin', password: PW }, tok: '' })).status, 200);
  admin = await login('admin', PW); assert.ok(admin);
  for (let i = 0; i < 60; i++) { if ((await req('/api/scan')).data.last) break; await sleep(250); }
  const db = new DatabaseSync(path.join(CONFIG, 'braxhn-tv.db'));
  db.exec('PRAGMA busy_timeout=5000');
  S.lib = Number(db.prepare('INSERT INTO libraries(name,type,path) VALUES(?,?,?)').run('Serier', 'show', path.join(MEDIA, 'saknas')).lastInsertRowid);
  const ins = db.prepare(`INSERT INTO items(library_id,kind,parent_id,title,sort_title,season,episode,duration,age,added,path) VALUES(?,?,?,?,?,?,?,?,?,?,?)`);
  const item = (kind, title, o = {}) => Number(ins.run(S.lib, kind, o.parent ?? null, title, title.toLowerCase(), o.season ?? null, o.episode ?? null,
    o.dur ?? null, o.age ?? null, NOW - 100, kind === 'show' ? null : path.join(MEDIA, 'saknas', title + '.mkv')).lastInsertRowid);
  // Bamse (barntillåten): säsong 1 med 8 avsnitt, säsong 2 med 4, ett specialavsnitt. S2E4 har egen åldersgräns 15.
  S.show = item('show', 'Bamse', { age: 0 });
  S.s1 = Array.from({ length: 8 }, (_, i) => item('episode', `Bamse S1E${i + 1}`, { parent: S.show, season: 1, episode: i + 1, dur: 600 }));
  S.s2 = Array.from({ length: 4 }, (_, i) => item('episode', `Bamse S2E${i + 1}`, { parent: S.show, season: 2, episode: i + 1, dur: 600, age: i === 3 ? 15 : null }));
  S.special = item('episode', 'Bamse special', { parent: S.show, season: 0, episode: 1, dur: 600 });
  // Vuxenserien (15 år) ska barnprofilen inte kunna blanda
  S.adult = item('show', 'Vuxenserien', { age: 15 });
  S.adultEps = [1, 2].map(e => item('episode', `Vuxen S1E${e}`, { parent: S.adult, season: 1, episode: e, dur: 600 }));
  db.close();
  assert.equal((await req('/api/profiles', { method: 'POST', body: { name: 'Lisa', maxAge: 7 } })).status, 200);
  const k = (await req('/api/profiles')).data.profiles.find(p => p.name === 'Lisa').id;
  kid = (await req('/api/profiles/switch', { method: 'POST', body: { id: k } })).data.token;
  assert.ok(kid);
  admin = await login('admin', PW);
});

t('Blanda serien: alla vanliga avsnitt en gång, i blandad ordning, sedan slut', async () => {
  const regular = [...S.s1, ...S.s2];
  const orders = [];
  for (let n = 0; n < 3; n++) {
    const r = await req(`/api/items/${S.show}/shuffle`);
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.match(r.data.shuffle, /^\d+$/);
    assert.equal(r.data.item.id, S.show);
    const ids = await chain(r.data);
    assert.equal(ids.length, regular.length, 'lika många som avsnitten: ' + ids);
    assert.deepEqual([...ids].sort((a, b) => a - b), regular, 'varje vanligt avsnitt exakt en gång (inget specialavsnitt)');
    orders.push(ids.join(','));
  }
  assert.ok(orders.some(o => o !== regular.join(',')), 'ordningen är blandad');
  assert.ok(new Set(orders).size > 1, 'en ny blandning ger en ny ordning');
});

t('förra avsnittet följer också blandningen, och utan nyckel gäller vanlig ordning', async () => {
  const r = (await req(`/api/items/${S.show}/shuffle`)).data;
  const ids = await chain(r);
  const mid = (await req(`/api/items/${ids[5]}?shuffle=${r.shuffle}`)).data;
  assert.equal(mid.prevId, ids[4]); assert.equal(mid.nextId, ids[6]);
  const plain = (await req(`/api/items/${S.s1[2]}`)).data;
  assert.equal(plain.nextId, S.s1[3]); assert.equal(plain.prevId, S.s1[1]); assert.equal(plain.shuffle, undefined);
  const bad = (await req(`/api/items/${S.s1[2]}?shuffle=nej`)).data;
  assert.equal(bad.nextId, S.s1[3], 'ogiltig nyckel ger vanlig ordning');
});

t('Blanda säsongen: bara den säsongens avsnitt', async () => {
  const r = (await req(`/api/items/${S.show}/shuffle?season=2`)).data;
  assert.match(r.shuffle, /^\d+\.2$/);
  assert.deepEqual([...(await chain(r))].sort((a, b) => a - b), S.s2);
  const sp = (await req(`/api/items/${S.show}/shuffle?season=0`)).data;
  assert.deepEqual(await chain(sp), [S.special], 'specialavsnitten går att blanda för sig');
  assert.equal((await req(`/api/items/${S.show}/shuffle?season=9`)).status, 404);
  assert.equal((await req(`/api/items/${S.s1[0]}/shuffle`)).status, 404, 'bara serier');
});

t('barnprofilen: åldersgränsen gäller i blandningen', async () => {
  assert.equal((await req(`/api/items/${S.adult}/shuffle`, { tok: kid })).status, 404, 'vuxenserien går inte att blanda');
  const r = (await req(`/api/items/${S.show}/shuffle`, { tok: kid })).data;
  const ids = await chain(r, kid);
  assert.equal(ids.length, 11);
  assert.ok(!ids.includes(S.s2[3]), 'avsnittet med åldersgräns 15 kommer aldrig');
  assert.equal((await req(`/api/items/${S.s2[3]}?shuffle=${r.shuffle}`, { tok: kid })).status, 403);
});

t('bibliotekets Blanda ger en blandnyckel för serier', async () => {
  const r = (await req(`/api/libraries/${S.lib}/shuffle`)).data;
  assert.match(r.shuffle || '', /^\d+$/, JSON.stringify(r));
  const ids = await chain({ play: r.play, shuffle: r.shuffle });
  assert.ok(ids.length === 12 || ids.length === 2, 'hela serien: ' + ids.length);
});

t('Fortsätt titta rubbas inte av avsnitt som spelats i Blanda', async () => {
  const prog = (id, position, shuffle) => req(`/api/items/${id}/progress`, { method: 'POST', body: { position, duration: 600, ...(shuffle ? { shuffle: true } : {}) } });
  // Vanlig ordning: S1E1 och S1E2 sedda → nästa är S1E3
  for (const id of S.s1.slice(0, 2)) assert.equal((await prog(id, 600)).status, 200);
  const nextOf = async () => (await req('/api/home')).data.continue.filter(x => x.show === S.show || x.id === S.show || S.s1.concat(S.s2).includes(x.id)).map(x => x.id);
  assert.deepEqual(await nextOf(), [S.s1[2]]);
  const pageNext = (await req(`/api/items/${S.show}`)).data.next.id;
  // Blanda: S2E3 sett och S1E6 halvvägs – serien ska fortfarande fortsätta med S1E3
  assert.equal((await prog(S.s2[2], 600, true)).data.watched, true);
  assert.equal((await prog(S.s1[5], 300, true)).status, 200);
  assert.deepEqual(await nextOf(), [S.s1[2]], 'Fortsätt titta pekar på S1E3');
  assert.equal((await req(`/api/items/${S.show}`)).data.next.id, pageNext, 'seriesidans Spela/Fortsätt är oförändrad (inte S1E6)');
  // Sedda i Blanda räknas ändå som sedda
  assert.equal((await req(`/api/items/${S.show}`)).data.children.find(e => e.id === S.s2[2]).watched, true);
  // Spelas avsnittet vanligt efteråt räknas det som vanligt igen
  assert.equal((await prog(S.s1[5], 300)).status, 200);
  assert.deepEqual(await nextOf(), [S.s1[5]], 'det vanligt påbörjade avsnittet visas');
});

// Ett avsnitt som redan setts eller påbörjats i vanlig ordning och sedan kommer i Blanda: den vanliga raden står kvar.
// Förut skrev framsteget över den (shuffled=1) – S1E1 sett, sedan serien blandad och S1E1 spelad halvvägs, och serien
// försvann ur Fortsätt titta. Den vanliga positionen flyttas inte heller av en blandad uppspelning (den börjar från
// början), men ses avsnittet klart i Blanda är det sett.
t('Blanda rubbar inte ett avsnitt som setts eller påbörjats i vanlig ordning', async () => {
  const db = new DatabaseSync(path.join(CONFIG, 'braxhn-tv.db'));
  db.exec('PRAGMA busy_timeout=5000');
  const ins = db.prepare(`INSERT INTO items(library_id,kind,parent_id,title,sort_title,season,episode,duration,added,path) VALUES(?,?,?,?,?,?,?,?,?,?)`);
  const show = Number(ins.run(S.lib, 'show', null, 'Pippi', 'pippi', null, null, null, NOW - 100, null).lastInsertRowid);
  const ep = [1, 2, 3, 4].map(e => Number(ins.run(S.lib, 'episode', show, `Pippi S1E${e}`, `pippi s1e${e}`, 1, e, 600, NOW - 100, path.join(MEDIA, 'saknas', `pippi${e}.mkv`)).lastInsertRowid));
  const row = (id) => db.prepare('SELECT position, watched, shuffled, updated FROM progress WHERE item_id=? AND user_id=(SELECT id FROM users WHERE name=?)').get(id, 'admin');
  const prog = (id, position, shuffle) => req(`/api/items/${id}/progress`, { method: 'POST', body: { position, duration: 600, ...(shuffle ? { shuffle: true } : {}) } });
  const home = async () => (await req('/api/home')).data.continue.filter(x => ep.includes(x.id)).map(x => ({ id: x.id, position: x.position }));
  const page = async () => { const n = (await req(`/api/items/${show}`)).data.next; return { id: n.id, position: n.position }; };
  try {
    // S1E1 sett i vanlig ordning → Fortsätt titta och seriesidan: S1E2
    assert.equal((await prog(ep[0], 600)).data.watched, true);
    assert.deepEqual(await home(), [{ id: ep[1], position: 0 }]);
    assert.deepEqual(await page(), { id: ep[1], position: 0 });
    // Blanda: S1E1 spelas halvvägs igen – serien ska ligga kvar
    assert.equal((await prog(ep[0], 300, true)).status, 200);
    assert.deepEqual(await home(), [{ id: ep[1], position: 0 }], 'serien ligger kvar i Fortsätt titta med S1E2');
    assert.deepEqual(await page(), { id: ep[1], position: 0 }, 'seriesidans Fortsätt: S1E2');
    assert.equal(row(ep[0]).shuffled, 0, 'raden är fortfarande vanlig');
    assert.equal(row(ep[0]).watched, 1);
    // S1E2 påbörjat vanligt vid 200 s, sedan i Blanda från början till 150 s: Fortsätt-platsen står kvar på 200 s
    assert.equal((await prog(ep[1], 200)).status, 200);
    const before = row(ep[1]);
    assert.deepEqual(await home(), [{ id: ep[1], position: 200 }]);
    await sleep(1100);
    assert.equal((await prog(ep[1], 150, true)).status, 200);
    assert.deepEqual(await home(), [{ id: ep[1], position: 200 }], 'positionen från vanlig ordning gäller');
    assert.deepEqual(await page(), { id: ep[1], position: 200 });
    assert.deepEqual(row(ep[1]), before, 'raden orörd (även tiden: serien flyttas inte först i raden)');
    // S1E2 setts klart i Blanda: sett, och serien fortsätter med S1E3
    assert.equal((await prog(ep[1], 600, true)).data.watched, true);
    assert.equal(row(ep[1]).shuffled, 0);
    assert.equal(row(ep[1]).watched, 1);
    assert.deepEqual(await home(), [{ id: ep[2], position: 0 }]);
    assert.deepEqual(await page(), { id: ep[2], position: 0 });
    // Ett avsnitt utan vanligt framsteg spelat i Blanda: som förut, räknas inte
    assert.equal((await prog(ep[3], 300, true)).status, 200);
    assert.equal(row(ep[3]).shuffled, 1);
    assert.deepEqual(await home(), [{ id: ep[2], position: 0 }]);
    assert.deepEqual(await page(), { id: ep[2], position: 0 });
    // Ett avsnitt som bara öppnats en kort stund i vanlig ordning (inte påbörjat) tas över av Blanda
    assert.equal((await prog(ep[2], 30)).status, 200);
    assert.equal((await prog(ep[2], 300, true)).status, 200);
    assert.equal(row(ep[2]).shuffled, 1, 'under gränsen för påbörjat: blandat');
    // Ett sett avsnitt som setts klart igen i Blanda: fortfarande vanligt och sett
    const w = row(ep[0]);
    assert.equal((await prog(ep[0], 600, true)).data.watched, true);
    assert.deepEqual(row(ep[0]), w, 'redan sett: raden orörd');
  } finally {
    db.prepare('DELETE FROM progress WHERE item_id IN (?,?,?,?)').run(...ep);
    db.prepare('DELETE FROM items WHERE parent_id=? OR id=?').run(show, show);
    db.close();
  }
});

// Apparnas regler (Expo: apps/expo/src/shufflecore.ts; iPhone och Android har samma i ShuffleCore.swift/.kt) mot den
// riktiga servern: knappen startar, spelaren hämtar varje avsnitt med nyckeln och tar nästa ur svaret, framsteget har
// shuffle: true – alla avsnitt kommer en gång, och Fortsätt titta och seriesidans Spela står kvar. Barnprofilen, som inte
// spelat något i de andra testerna: S1E1 sett i vanlig ordning, sedan säsong 2 blandad och spelad halvvägs. (Avsnitt som
// redan setts eller påbörjats i vanlig ordning provas i testet ovan.)
const appCore = process.features?.typescript ? await import('../apps/expo/src/shufflecore.ts') : null;
test('appens kärna följer blandningen till slutet utan att rubba Fortsätt titta', { skip: (!hasFfmpeg && 'ffmpeg saknas') || (!appCore && 'Node utan TypeScript-stöd') }, async () => {
  const c = appCore, tok = kid;
  assert.equal((await req(`/api/items/${S.s1[0]}/progress`, { method: 'POST', body: c.progressBody(600, 600, false), tok })).status, 200);
  const state = async () => ({ home: (await req('/api/home', { tok })).data.continue.map(x => x.id), next: (await req(`/api/items/${S.show}`, { tok })).data.next.id });
  const before = await state();
  assert.deepEqual(before, { home: [S.s1[1]], next: S.s1[1] }, 'Fortsätt titta: S1E2');
  const all = c.shuffleStart((await req(c.shufflePath(S.show), { tok })).data);
  assert.ok(all && [...S.s1, ...S.s2].includes(all.id), 'hela serien: första avsnittet och nyckeln');
  const st = c.shuffleStart((await req(c.shufflePath(S.show, 2), { tok })).data);
  assert.match(st.shuffle, /^\d+\.2$/, 'säsongens nyckel');
  const played = [];
  let cur = { id: st.id, shuffle: st.shuffle };
  for (let i = 0; cur && i < 50; i++) {
    const it = (await req(c.itemPath(cur.id, cur.shuffle), { tok })).data;
    assert.equal(c.activeKey(it), st.shuffle, 'servern följer nyckeln');
    played.push(it.id);
    assert.equal((await req(`/api/items/${it.id}/progress`, { method: 'POST', body: c.progressBody(300, 600, !!c.activeKey(it)), tok })).status, 200);
    const mix = c.shuffleNext(it);
    assert.ok(mix);
    if (mix.next) assert.equal(mix.next.shuffle, st.shuffle, 'samma nyckel till nästa avsnitt');
    cur = mix.next;
  }
  assert.deepEqual([...played].sort((a, b) => a - b), S.s2.slice(0, 3), 'säsongens avsnitt som barnet får se, en gång var, sedan slut');
  assert.deepEqual(await state(), before, 'Fortsätt titta och seriesidans Spela oförändrade');
  // Samma promenad utan shuffle: true (som apparna gjorde förut): då flyttar det slumpade avsnittet Fortsätt titta
  assert.equal((await req(`/api/items/${played.at(-1)}/progress`, { method: 'POST', body: c.progressBody(300, 600, false), tok })).status, 200);
  assert.notDeepEqual((await state()).home, before.home, 'utan flaggan rubbas Fortsätt titta');
});
