// Omdömen (server/reviews.js, routes/reviews.js, web/js/ui/reviews.js): stjärnor i halva steg och text om filmer och
// serier, ett omdöme per profil och titel, svar i en tråd, behörighet (åldersgräns och bibliotek, barnprofiler läser
// men skriver inte), filmversioner på huvudraden, inga omdömen om avsnitt, borttagning (egna, administratören allt),
// de privata betygen (sätts bara när inget finns), notiser (den som skrev och de som svarat, inte en själv, bara den
// som får se titeln), gränsen per timme och familjefiltret i texten.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { tmpDir } from './helpers/tmp.js';

const ROOT = tmpDir('bxtv-reviews-');
process.env.CONFIG_DIR = path.join(ROOT, 'config');
process.env.TRANSCODE_DIR = path.join(ROOT, 'tc');
process.env.MEDIA_ROOT = path.join(ROOT, 'media');
process.env.WATCH_FILES = '0';
fs.mkdirSync(path.join(ROOT, 'media'), { recursive: true });
const D = await import('../server/db.js');
const auth = await import('../server/auth.js');
const app = await import('../server/app.js');
const R = await import('../server/reviews.js');
const ratings = await import('../server/ratings.js');
const { resolve } = await import('../server/i18n.js');

const srv = http.createServer(app.handle);
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const B = `http://127.0.0.1:${srv.address().port}`;
after(() => srv.close());

// Notiserna fångas här i stället för att skickas (notifyUser och push)
const sent = [];
R.setNotifier((uid, m) => sent.push({ uid, m }));

const PW = 'Omdomen-test-2026!';
const mk = async (name, o = {}) => Number(D.run('INSERT INTO users(name,pass,is_admin,created,parent_id,max_age,libraries,family_filter) VALUES(?,?,?,0,?,?,?,?)',
  name, await auth.hashPw(PW), o.admin ? 1 : 0, o.parent ?? null, o.maxAge ?? null, o.libs ? JSON.stringify(o.libs) : null, o.filter ?? null).lastInsertRowid);
const lib = (name, type) => Number(D.run('INSERT INTO libraries(name,type,path) VALUES(?,?,?)', name, type, path.join(ROOT, 'media', name)).lastInsertRowid);
const MOVIES = lib('Filmer', 'movie'), SHOWS = lib('Serier', 'show'), OTHER = lib('Annat', 'movie');
const item = (o) => Number(D.run('INSERT INTO items(library_id,kind,title,year,age,parent_id,version_of,season,episode,added) VALUES(?,?,?,?,?,?,?,?,?,1)',
  o.lib, o.kind, o.title, o.year ?? 2020, o.age ?? null, o.parent ?? null, o.version ?? null, o.season ?? null, o.episode ?? null).lastInsertRowid);
const FILM = item({ lib: MOVIES, kind: 'movie', title: 'Vuxenfilmen', age: 15 });
const FILM4K = item({ lib: MOVIES, kind: 'movie', title: 'Vuxenfilmen', age: 15, version: FILM });
const KIDS = item({ lib: MOVIES, kind: 'movie', title: 'Barnfilmen', age: 0 });
const SHOW = item({ lib: SHOWS, kind: 'show', title: 'Serien', age: 7 });
const EP = item({ lib: SHOWS, kind: 'episode', title: 'Pilot', parent: SHOW, season: 1, episode: 1 });
const HIDDEN = item({ lib: OTHER, kind: 'movie', title: 'Annan film', age: 0 });

const ADMIN = await mk('Anton', { admin: true });
const BO = await mk('Bo');
const EVA = await mk('Eva');
const BARN = await mk('Lillan', { parent: BO, maxAge: 7, filter: 'mute' });
const SMAL = await mk('Smal', { libs: [MOVIES] }); // ser bara filmbiblioteket
const hdr = (id) => ({ authorization: 'Bearer ' + auth.createSession(id, 'app') });
const H = { admin: hdr(ADMIN), bo: hdr(BO), eva: hdr(EVA), barn: hdr(BARN), smal: hdr(SMAL) };
async function req(p, h, { method = 'GET', body } = {}) {
  const headers = { ...h }; if (body !== undefined) headers['content-type'] = 'application/json';
  const r = await fetch(B + '/api' + p, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  const text = await r.text(); let data = null; try { data = JSON.parse(text); } catch {}
  return { status: r.status, data, text };
}
const put = (id, h, body) => req(`/items/${id}/reviews`, h, { method: 'PUT', body });
const replyTo = (rid, h, text) => req(`/reviews/${rid}/replies`, h, { method: 'POST', body: { text } });
const byName = (d, name) => d.reviews.find(r => r.by.name === name);

// ---------------- rena funktioner ----------------
test('texten: styrtecken bort, radbrytningar kvar, för lång text nekas', () => {
  assert.equal(R.cleanText('  Hej\u0000 där\r\nrad två  ', 100), 'Hej  där\nrad två');
  assert.equal(R.cleanText('a\n\n\n\n\n\nb', 100), 'a\n\n\nb');
  assert.equal(R.cleanText('x'.repeat(11), 10), null);
  assert.equal(R.cleanText(null, 10), '');
});

test('gränsen per timme: svar och omdömen räknas var för sig och släpper efter en timme', () => {
  R.resetLimits();
  const t0 = 1_800_000_000_000;
  for (let i = 0; i < R.PER_HOUR.reply; i++) R.countWrite(999, 'reply', t0 + i);
  assert.throws(() => R.countWrite(999, 'reply', t0 + 100), (e) => e.status === 429);
  R.countWrite(999, 'review', t0 + 100); // andra sortens gräns är egen
  R.countWrite(998, 'reply', t0 + 100); // och andra profilers
  R.countWrite(999, 'reply', t0 + 3600e3 + 10); // en timme senare går det igen
  R.resetLimits();
});

test('notisen: namn och titel i den personliga notisen, pushen säger bara vad som hänt', () => {
  const m = R.message({ name: 'Eva' }, { id: 7 }, { id: 3, title: 'Filmen', year: 2001 });
  assert.equal(resolve('sv', m.title), 'Nytt svar om Filmen (2001)');
  assert.equal(resolve('en', m.message), 'Eva replied in a thread about Filmen (2001). Open the title and read under Reviews.');
  assert.equal(resolve('en', m.push.title), 'New reply to a review');
  assert.doesNotMatch(resolve('sv', m.push.body), /Filmen|Eva/);
  assert.deepEqual(m.push.data, { kind: 'review', id: 3, review: 7 });
});

// ---------------- mot servern ----------------
test('skriva: halva stjärnor, ett omdöme per profil, snittet och det privata betyget', async () => {
  ratings.set(BO, 'item', FILM, 4); // Bo har redan ett privat betyg (2 stjärnor)
  let r = await put(FILM, H.admin, { stars: 4.5, text: 'Riktigt bra!\nSe den.' });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.data.count, 1);
  assert.equal(r.data.average, 4.5);
  assert.equal(r.data.canWrite, true);
  assert.deepEqual(r.data.reviews[0].text, 'Riktigt bra!\nSe den.');
  assert.equal(ratings.getOne(ADMIN, 'item', FILM), 9, 'inget privat betyg → samma som omdömet');

  r = await put(FILM, H.bo, { stars: '3.5' });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.data.average, 4);
  assert.equal(byName(r.data, 'Bo').text, '');
  assert.equal(r.data.reviews[0].by.name, 'Bo', 'det egna omdömet först');
  assert.equal(ratings.getOne(BO, 'item', FILM), 4, 'ett befintligt privat betyg ändras inte');

  // Samma profil igen: omdömet ändras, inget nytt
  r = await put(FILM, H.bo, { stars: 5, text: 'Ändrade mig' });
  assert.equal(r.data.count, 2);
  assert.equal(r.data.average, 4.8); // (4,5 + 5) / 2 = 4,75 → en decimal
  assert.equal(byName(r.data, 'Bo').stars, 5);
  assert.equal(D.get('SELECT COUNT(*) AS n FROM reviews WHERE item_id=? AND user_id=?', FILM, BO).n, 1);

  for (const stars of [0, 6, 4.3, 0.5, 'x', null, '4,5']) assert.equal((await put(FILM, H.eva, { stars })).status, 400, `stjärnor ${stars}`);
  assert.equal((await put(FILM, H.eva, { stars: 4, text: 'x'.repeat(R.MAX_TEXT + 1) })).status, 400, 'för lång text');
  assert.equal((await put(FILM, H.eva, { stars: 4, text: 'x'.repeat(R.MAX_TEXT) })).status, 200, 'precis max');
  assert.equal((await req(`/items/${FILM}/reviews`, H.eva, { method: 'DELETE' })).status, 200);
});

test('filmversioner hör till huvudraden, serier får omdömen men inte avsnitt', async () => {
  const r = await put(FILM4K, H.eva, { stars: 1 });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.data.itemId, FILM);
  assert.ok(byName((await req(`/items/${FILM}/reviews`, H.admin)).data, 'Eva'));
  assert.equal(D.get('SELECT item_id FROM reviews WHERE user_id=?', EVA).item_id, FILM);
  await req(`/items/${FILM}/reviews`, H.eva, { method: 'DELETE' });
  assert.equal((await put(SHOW, H.eva, { stars: 3 })).status, 200);
  const ep = await put(EP, H.eva, { stars: 3 });
  assert.equal(ep.status, 400);
  assert.match(ep.data.error, /hela serien/);
  assert.equal((await req(`/items/${EP}/reviews`, H.eva)).status, 400);
  assert.equal((await req('/items/99999/reviews', H.eva)).status, 404);
});

test('behörighet: åldersgräns och bibliotek, barnprofiler läser men skriver inte', async () => {
  // Barnet (max 7 år) ser inte Vuxenfilmen (15) och inte dess omdömen eller trådar
  assert.equal((await req(`/items/${FILM}/reviews`, H.barn)).status, 404);
  const rid = byName((await req(`/items/${FILM}/reviews`, H.admin)).data, 'Anton').id;
  assert.equal((await replyTo(rid, H.barn, 'hej')).status, 404);
  assert.equal((await req(`/reviews/${rid}`, H.barn, { method: 'DELETE' })).status, 404);
  // Barnfilmen: läsa går, skriva och svara nekas
  await put(KIDS, H.bo, { stars: 4, text: 'Mysig' });
  const k = await req(`/items/${KIDS}/reviews`, H.barn);
  assert.equal(k.status, 200);
  assert.equal(k.data.canWrite, false);
  assert.equal(k.data.count, 1);
  assert.equal((await put(KIDS, H.barn, { stars: 5 })).status, 403);
  assert.equal((await replyTo(k.data.reviews[0].id, H.barn, 'Jag med!')).status, 403);
  assert.equal(ratings.getOne(BARN, 'item', KIDS), 0);
  // Profilen som bara ser filmbiblioteket: inte serien, inte den andra filmen
  assert.equal((await req(`/items/${SHOW}/reviews`, H.smal)).status, 404);
  assert.equal((await req(`/items/${HIDDEN}/reviews`, H.smal)).status, 404);
  const sid = byName((await req(`/items/${SHOW}/reviews`, H.admin)).data, 'Eva').id;
  assert.equal((await replyTo(sid, H.smal, 'hej')).status, 404);
  assert.equal((await req(`/items/${FILM}/reviews`, H.smal)).status, 200);
});

test('trådar: svar i tidsordning, notis till den som skrev och de som svarat, inte till en själv', async () => {
  sent.length = 0;
  const rid = byName((await req(`/items/${FILM}/reviews`, H.admin)).data, 'Anton').id;
  let r = await replyTo(rid, H.eva, 'Håller med!');
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(sent.map(s => s.uid), [ADMIN], 'den som skrev omdömet');
  r = await replyTo(rid, H.bo, 'Inte jag');
  assert.deepEqual(sent.slice(1).map(s => s.uid).sort(), [ADMIN, EVA].sort(), 'den som skrev och den som svarat');
  r = await replyTo(rid, H.admin, 'Ni får se om den');
  assert.deepEqual(sent.slice(3).map(s => s.uid).sort(), [BO, EVA].sort(), 'inte till den som själv skrev');
  const th = byName(r.data, 'Anton').replies;
  assert.deepEqual(th.map(c => c.text), ['Håller med!', 'Inte jag', 'Ni får se om den']);
  assert.deepEqual(th.map(c => c.by.name), ['Eva', 'Bo', 'Anton']);
  assert.ok(th.every(c => Number.isInteger(c.created)));
  assert.equal((await replyTo(rid, H.eva, '   ')).status, 400, 'tomt svar');
  assert.equal((await replyTo(rid, H.eva, 'x'.repeat(R.MAX_REPLY + 1))).status, 400, 'för långt svar');
  // Den som inte längre får se titeln får ingen notis
  D.run('UPDATE users SET libraries=? WHERE id=?', JSON.stringify([SHOWS]), EVA);
  sent.length = 0;
  await replyTo(rid, H.bo, 'Eva ser den inte längre');
  assert.deepEqual(sent.map(s => s.uid), [ADMIN]);
  D.run('UPDATE users SET libraries=NULL WHERE id=?', EVA);
  // Senast aktiva tråden kommer före (efter det egna omdömet): Bos omdöme är äldre än svaren i Antons tråd
  D.run('UPDATE reviews SET updated=updated-100, created=created-100 WHERE user_id=? AND item_id=?', BO, FILM);
  const order = (await req(`/items/${FILM}/reviews`, H.eva)).data.reviews.map(x => x.by.name);
  assert.deepEqual(order, ['Anton', 'Bo']);
});

test('borttagning: egna svar och omdömen, administratören tar bort allt och tråden försvinner med omdömet', async () => {
  let d = (await req(`/items/${FILM}/reviews`, H.eva)).data;
  const anton = byName(d, 'Anton'), bo = byName(d, 'Bo');
  const evas = anton.replies.find(c => c.by.name === 'Eva'), bos = anton.replies.find(c => c.by.name === 'Bo');
  assert.equal(evas.canDelete, true);
  assert.equal(bos.canDelete, false);
  assert.equal(bo.canDelete, false);
  assert.equal((await req(`/reviews/${anton.id}/replies/${bos.id}`, H.eva, { method: 'DELETE' })).status, 403);
  assert.equal((await req(`/reviews/${bo.id}`, H.eva, { method: 'DELETE' })).status, 403);
  assert.equal((await req(`/reviews/${bo.id}/replies/${evas.id}`, H.eva, { method: 'DELETE' })).status, 404, 'svaret hör till en annan tråd');
  let r = await req(`/reviews/${anton.id}/replies/${evas.id}`, H.eva, { method: 'DELETE' });
  assert.equal(r.status, 200);
  assert.ok(!byName(r.data, 'Anton').replies.some(c => c.id === evas.id));
  assert.equal((await req(`/items/${FILM}/reviews`, H.eva, { method: 'DELETE' })).status, 404, 'Eva har inget omdöme om filmen');
  // Administratören: någon annans svar och omdöme
  d = (await req(`/items/${FILM}/reviews`, H.admin)).data;
  assert.ok(byName(d, 'Bo').canDelete);
  r = await req(`/reviews/${anton.id}/replies/${bos.id}`, H.admin, { method: 'DELETE' });
  assert.equal(r.status, 200);
  const replies = D.get('SELECT COUNT(*) AS n FROM review_replies WHERE review_id=?', anton.id).n;
  assert.ok(replies > 0);
  r = await req(`/reviews/${bo.id}`, H.admin, { method: 'DELETE' });
  assert.equal(r.status, 200);
  assert.equal(r.data.count, 1);
  // Bo tar bort sitt eget (på Barnfilmen) via titeln; Anton sitt via id: tråden går med
  assert.equal((await req(`/items/${KIDS}/reviews`, H.bo, { method: 'DELETE' })).status, 200);
  r = await req(`/reviews/${anton.id}`, H.admin, { method: 'DELETE' });
  assert.equal(r.data.count, 0);
  assert.equal(r.data.average, null);
  assert.equal(D.get('SELECT COUNT(*) AS n FROM review_replies WHERE review_id=?', anton.id).n, 0);
  assert.equal((await req(`/reviews/${anton.id}`, H.admin, { method: 'DELETE' })).status, 404);
  assert.equal(ratings.getOne(ADMIN, 'item', FILM), 9, 'det privata betyget finns kvar');
});

test('familjefiltret: svordomar maskeras för profiler med filtret på, texten sparas som den skrevs', async () => {
  const r = await put(KIDS, H.eva, { stars: 2, text: 'What the fuck was that' });
  assert.equal(byName(r.data, 'Eva').text, 'What the fuck was that');
  const k = await req(`/items/${KIDS}/reviews`, H.barn);
  assert.doesNotMatch(byName(k.data, 'Eva').text, /fuck/);
  assert.match(byName(k.data, 'Eva').text, /\*\*\*/);
});

test('webben: användarnas text och namn ritas med esc(), aldrig som HTML', () => {
  const src = fs.readFileSync(path.join(import.meta.dirname, '..', 'web', 'js', 'ui', 'reviews.js'), 'utf8');
  for (const m of src.matchAll(/\$\{([^{}]*\b(?:text|name)\b[^{}]*)\}/g)) {
    assert.match(m[1], /^esc\(|esc\(|t\(|initial\(/, `osäker text i mallen: \${${m[1]}}`);
  }
  assert.match(src, /esc\(r\.text\)/);
  assert.match(src, /esc\(c\.text\)/);
});
