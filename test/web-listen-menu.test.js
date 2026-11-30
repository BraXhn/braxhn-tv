// Kortmenyn i Fortsätt lyssna i riktig Chrome (web/js/ui/cardmenu.js listenActions, ui/cards.js listenCard): ⋮ på en
// ljudbok på startsidan ger Markera som färdig, Markera som ej påbörjad och Ta bort från Fortsätt lyssna; kortet lämnar
// hyllan, servern sparar valet och Ångra lägger tillbaka det. Menyn öppnas också med tangentbordet (Shift+F10, som
// fjärrkontrollens Menu-knapp) och finns på poddavsnitt och på ljudbokssidans hylla. I TV-läge (?tv=1) nås Ångra med
// fjärrkontrollen och fokus hamnar på kortet som kom tillbaka (Fortsätt titta och Fortsätt lyssna). Markeras boken som
// spelas i musikfältet stängs spelaren utan att spara, så att nästa sparning (var 15:e s) inte tar tillbaka valet.
// Hoppas över utan Google Chrome, Playwright eller ffmpeg. SHOTS=<mapp> sparar skärmbilder (1280×800 och 390×844).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { startServer } from './media/server.mjs';
import { freePort } from './helpers/port.js';
import { CHROME, chromium, launchChrome, loginPage } from './helpers/chrome.js';

const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;
const skip = !CHROME ? 'Google Chrome saknas' : !chromium ? 'Playwright saknas' : !hasFfmpeg ? 'ffmpeg saknas' : false;
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'bxtv-listenweb-'));
const SHOTS = process.env.SHOTS || '';
let srv, browser;
const S = {};

before(async () => {
  if (skip) return;
  fs.mkdirSync(path.join(ROOT, 'media', 'Filmer'), { recursive: true });
  // Tre korta filmer till Fortsätt titta (TV-testet)
  const f = path.join(ROOT, 'media', 'Filmer', 'Alfa (2001).mp4');
  spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=size=160x90:rate=5', '-t', '1', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', f]);
  for (const n of ['Beta (2002)', 'Gamma (2003)']) fs.copyFileSync(f, path.join(ROOT, 'media', 'Filmer', n + '.mp4'));
  // En riktig bok (5 min mp3) som spelas i musikfältet – skannas in först i det sista testet
  const bdir = path.join(ROOT, 'media', 'Böcker', 'Testförfattaren', 'Spelboken');
  fs.mkdirSync(bdir, { recursive: true });
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=f=440:r=44100:d=300', '-ac', '1', '-b:a', '32k',
    '-metadata', 'album=Spelboken', '-metadata', 'artist=Testförfattaren', path.join(bdir, '01.mp3')]);
  srv = await startServer({ root: ROOT, media: path.join(ROOT, 'media'), port: await freePort(), env: { NODE_ENV: 'test', TMDB_API_KEY: '', WATCH_FILES: '0', HWACCEL: 'none' } });
  await srv.setup();
  const db = new DatabaseSync(path.join(ROOT, 'config', 'braxhn-tv.db'));
  db.exec('PRAGMA busy_timeout=5000');
  const uid = db.prepare("SELECT id FROM users WHERE name='admin'").get().id;
  const now = Math.floor(Date.now() / 1000);
  S.lib = Number(db.prepare(`INSERT INTO libraries(name,type,path) VALUES('Ljudböcker','audiobook',?)`).run(path.join(ROOT, 'media', 'saknas')).lastInsertRowid);
  const ins = db.prepare('INSERT INTO books(library_id,key,title,sort_title,author,duration,added) VALUES(?,?,?,?,?,36000,?)');
  [S.a, S.b, S.c] = [['Mio min Mio', 'Astrid Lindgren'], ['Nils Holgerssons underbara resa', 'Selma Lagerlöf'], ['Bröderna Lejonhjärta', 'Astrid Lindgren']]
    .map(([n, a]) => Number(ins.run(S.lib, '/b/' + n, n, n.toLowerCase(), a, now).lastInsertRowid));
  const prog = db.prepare('INSERT INTO book_progress(user_id,book_id,position,finished,updated) VALUES(?,?,?,0,?)');
  prog.run(uid, S.a, 9000, now - 10); prog.run(uid, S.b, 2000, now - 20); prog.run(uid, S.c, 30000, now - 30);
  db.exec(`INSERT INTO podcasts(id,url,title,added) VALUES(1,'https://example.invalid/feed','Testpodden',${now})`);
  db.exec(`INSERT INTO podcast_episodes(id,podcast_id,guid,title,duration,url,added) VALUES(1,1,'g1','Avsnitt ett',3600,'https://example.invalid/1.mp3',${now})`);
  db.prepare('INSERT INTO podcast_progress(user_id,episode_id,position,played,updated) VALUES(?,1,1200,0,?)').run(uid, now - 40);
  // Filmerna: långa (positionen räknas inte som sedd) och påbörjade i ordningen Alfa, Beta, Gamma
  db.exec('UPDATE items SET duration=3600');
  const film = (n) => db.prepare('SELECT id FROM items WHERE title=?').get(n).id;
  [S.alfa, S.beta, S.gamma] = ['Alfa', 'Beta', 'Gamma'].map(film);
  const pr = db.prepare('INSERT INTO progress(user_id,item_id,position,duration,watched,updated) VALUES(?,?,600,3600,0,?)');
  pr.run(uid, S.alfa, now - 5); pr.run(uid, S.beta, now - 6); pr.run(uid, S.gamma, now - 7);
  db.close();
  browser = await launchChrome();
});
after(async () => { await browser?.close(); await srv?.stop(); fs.rmSync(ROOT, { recursive: true, force: true }); });

const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const listening = async () => (await srv.req('/api/home')).data.listening.map(x => `${x.type}:${x.id}`);
const book = async (id) => (await srv.req(`/api/audiobooks/book/${id}`)).data;
const shelfKeys = (p) => p.$$eval('[data-row="listening"] .card', els => els.map(e => e.dataset.listen));
/** Öppnar menyn med ⋮ på kortet och väljer raden med texten */
async function choose(p, key, label) {
  const card = `[data-row="listening"] .card[data-listen="${key}"]`;
  await p.hover(card);
  await p.click(`${card} .cmenu`);
  await p.waitForSelector('[role=menu]');
  await p.click(`[role=menu] [role=menuitem]:has-text("${label}")`);
  await p.waitForSelector(card, { state: 'detached' });
}
const undo = async (p) => { await p.click('.toast button:has-text("Ångra"), [role=status] button:has-text("Ångra")'); await sleep(400); };

test('Fortsätt lyssna: kortmenyn markerar som färdig, ej påbörjad och tar bort – med Ångra', { skip }, async () => {
  const { p, close } = await loginPage(browser, srv.base, null, { viewport: { width: 1280, height: 800 }, locale: 'sv-SE' });
  const errors = [];
  p.on('pageerror', e => errors.push(e.message));
  try {
    await p.evaluate(() => { location.hash = '#/'; });
    await p.waitForSelector('[data-row="listening"] .card[data-listen]', { timeout: 20000 });
    assert.deepEqual(await shelfKeys(p), [`book:${S.a}`, `book:${S.b}`, `book:${S.c}`, 'podcast:1']);
    // Menyn: de tre valen
    await p.hover(`.card[data-listen="book:${S.a}"]`);
    await p.click(`.card[data-listen="book:${S.a}"] .cmenu`);
    await p.waitForSelector('[role=menu]');
    const items = await p.$$eval('[role=menu] [role=menuitem]', els => els.map(e => e.textContent.trim()));
    for (const l of ['Markera som färdig', 'Markera som ej påbörjad', 'Ta bort från Fortsätt lyssna', 'Visa boken'])
      assert.ok(items.some(x => x.includes(l)), `${l} saknas i ${items}`);
    await sleep(300); // menyn tonar in
    if (SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); await p.screenshot({ path: path.join(SHOTS, 'fortsatt-lyssna-meny-1280x800.png') }); }
    await p.keyboard.press('Escape');

    // 1. Ta bort: kortet försvinner, positionen finns kvar; Ångra lägger tillbaka det
    await choose(p, `book:${S.a}`, 'Ta bort från Fortsätt lyssna');
    assert.ok(!(await listening()).includes(`book:${S.a}`));
    assert.equal((await book(S.a)).position, 9000);
    await undo(p);
    assert.ok((await shelfKeys(p)).includes(`book:${S.a}`), 'kortet tillbaka efter Ångra');
    assert.ok((await listening()).includes(`book:${S.a}`));

    // 2. Markera som färdig: utläst på servern, Ångra ger tillbaka positionen
    await choose(p, `book:${S.a}`, 'Markera som färdig');
    let b = await book(S.a);
    assert.deepEqual([b.finished, b.position], [true, 0]);
    assert.ok(!(await listening()).includes(`book:${S.a}`));
    await undo(p);
    b = await book(S.a);
    assert.deepEqual([b.finished, b.position], [false, 9000]);
    assert.ok((await listening()).includes(`book:${S.a}`));

    // 3. Markera som ej påbörjad (utan Ångra)
    await choose(p, `book:${S.b}`, 'Markera som ej påbörjad');
    b = await book(S.b);
    assert.deepEqual([b.finished, b.position], [false, 0]);
    assert.ok(!(await listening()).includes(`book:${S.b}`));

    // Tangentbord (fjärrkontrollens Menu-knapp): fokus på kortet, Shift+F10, pilar och Enter
    await p.focus(`.card[data-listen="book:${S.c}"] .clink`);
    await p.keyboard.press('Shift+F10');
    await p.waitForSelector('[role=menu]');
    await sleep(150);
    assert.equal(await p.evaluate(() => document.activeElement.getAttribute('role')), 'menuitem');
    for (let i = 0; i < 6 && !(await p.evaluate(() => document.activeElement.textContent.includes('Ta bort från Fortsätt lyssna'))); i++) await p.keyboard.press('ArrowDown');
    await p.keyboard.press('Enter');
    await p.waitForSelector(`.card[data-listen="book:${S.c}"]`, { state: 'detached' });
    assert.ok(!(await listening()).includes(`book:${S.c}`));
    assert.equal((await book(S.c)).position, 30000);
    assert.ok(await p.evaluate(() => !!document.activeElement?.closest('.card, #main')), 'fokus stannar i sidan');

    // Poddavsnitt: samma meny
    await choose(p, 'podcast:1', 'Markera som färdig');
    assert.equal((await srv.req('/api/podcasts/episodes/1')).data.played, true);
    assert.deepEqual(await listening(), [`book:${S.a}`]);
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

test('Fortsätt lyssna på telefonen och på ljudbokssidan', { skip }, async () => {
  const { p, close } = await loginPage(browser, srv.base, null, { viewport: { width: 390, height: 844 }, locale: 'sv-SE', hasTouch: true, isMobile: true });
  const errors = [];
  p.on('pageerror', e => errors.push(e.message));
  try {
    await p.evaluate(() => { location.hash = '#/'; });
    await p.waitForSelector(`[data-row="listening"] .card[data-listen="book:${S.a}"]`, { timeout: 20000 });
    await p.click(`.card[data-listen="book:${S.a}"] .cmenu`);
    await p.waitForSelector('[role=menu]');
    await sleep(300);
    if (SHOTS) await p.screenshot({ path: path.join(SHOTS, 'fortsatt-lyssna-meny-390x844.png') });
    await p.keyboard.press('Escape');
    // Ljudbokssidans hylla har samma meny
    await p.evaluate((lib) => { location.hash = `#/books/${lib}`; }, S.lib);
    await p.waitForSelector(`[data-row="listening"] .card[data-listen="book:${S.a}"]`, { timeout: 20000 });
    if (SHOTS) await p.screenshot({ path: path.join(SHOTS, 'ljudbokssidan-390x844.png') });
    await choose(p, `book:${S.a}`, 'Ta bort från Fortsätt lyssna');
    assert.deepEqual((await srv.req(`/api/audiobooks/${S.lib}`)).data.continue, []);
    assert.equal(await p.$('[data-row="listening"]').then(el => el?.evaluate(e => e.closest('.section').hidden)), true, 'den tomma hyllan döljs');
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

// Fjärrkontrollen: bara pilar, Enter och Menu-knappen (ContextMenu) – inga focus()- eller klickgenvägar
const active = (p) => p.evaluate(() => {
  const a = document.activeElement, c = a?.closest('.card');
  return { card: c ? c.dataset.listen || c.dataset.id : null, clink: !!a?.matches('.card > .clink'), undo: !!a?.matches('#toast .toast-act'),
    text: (a?.textContent || '').trim().slice(0, 60), tag: a?.tagName };
});
/** Pilar tills fokus står på kortet (sel) */
async function arrowTo(p, sel) {
  for (let i = 0; i < 40; i++) {
    const key = await p.evaluate((sel) => {
      const a = document.activeElement, t = document.querySelector(sel);
      if (!t) return 'saknas';
      if (a && t.contains(a)) return '';
      if (!a || a === document.body) return 'ArrowDown';
      const r = a.getBoundingClientRect(), q = t.getBoundingClientRect();
      if (q.top >= r.bottom - 2) return 'ArrowDown';
      if (q.bottom <= r.top + 2) return 'ArrowUp';
      return q.left > r.left ? 'ArrowRight' : 'ArrowLeft';
    }, sel);
    if (!key) return;
    assert.notEqual(key, 'saknas', sel + ' finns inte');
    await p.keyboard.press(key); await sleep(120);
  }
  assert.fail(`nådde inte ${sel} med pilarna (fokus: ${JSON.stringify(await active(p))})`);
}
/** Menu-knappen på kortet, pilar till raden och Enter */
async function remoteChoose(p, sel, label) {
  await arrowTo(p, sel);
  await p.keyboard.press('ContextMenu');
  await p.waitForSelector('[role=menu]');
  await sleep(150);
  for (let i = 0; i < 15 && !(await p.evaluate((l) => document.activeElement?.textContent.includes(l), label)); i++) await p.keyboard.press('ArrowDown');
  assert.ok(await p.evaluate((l) => document.activeElement?.textContent.includes(l), label), `${label} i menyn`);
  await p.keyboard.press('Enter');
  await p.waitForSelector(sel, { state: 'detached' });
  await sleep(300);
}
/** Högst nio pilar (ned, sedan höger) för att nå Ångra */
async function arrowToUndo(p) {
  for (const key of ['ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowRight', 'ArrowRight', 'ArrowRight']) {
    if ((await active(p)).undo) return true;
    await p.keyboard.press(key); await sleep(120);
  }
  return (await active(p)).undo;
}

test('TV-läge: Ångra nås med fjärrkontrollen och fokus går till kortet som kom tillbaka', { skip }, async () => {
  // Fortsätt lyssna som från början (de andra testerna har tagit bort böcker och podden)
  const db = new DatabaseSync(path.join(ROOT, 'config', 'braxhn-tv.db'));
  db.exec('PRAGMA busy_timeout=5000');
  const now = Math.floor(Date.now() / 1000);
  const bp = db.prepare('UPDATE book_progress SET position=?, finished=0, hidden=NULL, updated=? WHERE book_id=?');
  bp.run(9000, now - 10, S.a); bp.run(2000, now - 20, S.b); bp.run(30000, now - 30, S.c);
  db.prepare('UPDATE podcast_progress SET position=1200, played=0, hidden=NULL, updated=? WHERE episode_id=1').run(now - 40);
  db.close();
  const continueIds = async () => (await srv.req('/api/home')).data.continue.map(i => i.id);
  assert.deepEqual(await continueIds(), [S.alfa, S.beta, S.gamma]);
  assert.deepEqual(await listening(), [`book:${S.a}`, `book:${S.b}`, `book:${S.c}`, 'podcast:1']);

  const { p, close } = await loginPage(browser, srv.base, null, { viewport: { width: 1280, height: 800 }, locale: 'sv-SE' });
  const errors = [];
  p.on('pageerror', e => errors.push(e.message));
  try {
    await p.goto(srv.base + '/?tv=1#/');
    await p.waitForSelector('[data-row="continue"] .card[data-id]', { timeout: 20000 });
    await p.waitForSelector('[data-row="listening"] .card[data-listen]', { timeout: 20000 });
    assert.ok(await p.evaluate(() => document.documentElement.classList.contains('tv')), 'TV-läge');
    await sleep(500);

    const cases = [
      { row: 'continue', key: String(S.beta), attr: 'id', label: 'Ta bort från Fortsätt titta', next: String(S.gamma),
        onServer: async () => (await continueIds()).includes(S.beta) },
      { row: 'listening', key: `book:${S.b}`, attr: 'listen', label: 'Ta bort från Fortsätt lyssna', next: `book:${S.c}`,
        onServer: async () => (await listening()).includes(`book:${S.b}`) },
    ];
    for (const c of cases) {
      const sel = `[data-row="${c.row}"] .card[data-${c.attr}="${c.key}"]`;
      // 1. Ta bort och Ångra: Ångra nås med pilarna, Enter ångrar och fokus står på kortet som kom tillbaka
      await remoteChoose(p, sel, c.label);
      assert.equal(await c.onServer(), false, `${c.key} borttaget på servern`);
      assert.ok(await arrowToUndo(p), `${c.row}: Ångra nås inte med pilarna (fokus: ${JSON.stringify(await active(p))})`);
      if (SHOTS) await p.screenshot({ path: path.join(SHOTS, `tv-angra-${c.row}-1280x800.png`) });
      await p.keyboard.press('Enter');
      await p.waitForSelector(sel);
      await sleep(400);
      let a = await active(p);
      assert.deepEqual([a.card, a.clink], [c.key, true], `${c.row}: fokus efter Ångra på kortet som kom tillbaka (${JSON.stringify(a)})`);
      assert.equal(await c.onServer(), true, `${c.key} tillbaka på servern`);
      // Nästa pil går från kortet, inte från början av sidan
      await p.keyboard.press('ArrowRight'); await sleep(150);
      assert.equal((await active(p)).card, c.next, `${c.row}: → efter Ångra går till kortet bredvid`);

      // 2. Ta bort utan Ångra: en pil från meddelandet lämnar det och fokus står på kortet bredvid det borttagna
      await remoteChoose(p, sel, c.label);
      assert.ok(await arrowToUndo(p), `${c.row}: Ångra nås inte andra gången`);
      await p.keyboard.press('ArrowUp'); await sleep(300);
      a = await active(p);
      assert.deepEqual([a.card, a.clink], [c.next, true], `${c.row}: fokus på kortet bredvid efter val utan Ångra (${JSON.stringify(a)})`);
      assert.equal(await p.evaluate(() => document.querySelector('#toast').classList.contains('on')), false, 'meddelandet stängs');
      assert.equal(await c.onServer(), false, `${c.key} borta utan Ångra`);
    }
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

test('Markeras boken som spelas som färdig eller ej påbörjad stängs spelaren – valet står kvar 20 s senare', { skip }, async () => {
  // Ett andra ljudboksbibliotek med den riktiga boken
  assert.equal((await srv.req('/api/libraries', { method: 'POST', body: { name: 'Böcker', type: 'audiobook', path: path.join(ROOT, 'media', 'Böcker') } })).status, 200);
  const db = new DatabaseSync(path.join(ROOT, 'config', 'braxhn-tv.db'));
  db.exec('PRAGMA busy_timeout=5000');
  let id = 0;
  for (let i = 0; i < 240 && !id; i++) {
    await sleep(500);
    if (!(await srv.req('/api/scan')).data.running) id = db.prepare("SELECT b.id FROM books b JOIN book_files f ON f.book_id=b.id WHERE b.title='Spelboken'").get()?.id || 0;
  }
  db.close();
  assert.ok(id, 'boken är inläst');
  assert.equal((await srv.req(`/api/audiobooks/book/${id}/progress`, { method: 'POST', body: { position: 150 } })).status, 200);
  const { p, close } = await loginPage(browser, srv.base, null, { viewport: { width: 1280, height: 800 }, locale: 'sv-SE' });
  const errors = [];
  p.on('pageerror', e => errors.push(e.message));
  const key = `book:${id}`;
  const state = async () => { const b = await book(id); return [b.finished, Math.round(b.position)]; };
  const barOpen = () => p.evaluate(() => !document.querySelector('#mbar')?.hidden);
  /** Spelar boken från boksidan (Fortsätt) tills elementet gått minst 2 s */
  async function playBook() {
    await p.evaluate((i) => { location.hash = `#/book/${i}`; }, id);
    await p.click('#bp');
    await p.waitForFunction(() => { const a = document.querySelector('#maudio'); return a && !a.paused && a.currentTime > 2; }, null, { timeout: 20000 });
  }
  const home = async () => { await p.evaluate(() => { location.hash = '#/'; }); await p.waitForSelector(`[data-row="listening"] .card[data-listen="${key}"]`, { timeout: 20000 }); };
  try {
    // 1. Markera som färdig medan boken spelas
    await playBook();
    await home();
    await choose(p, key, 'Markera som färdig');
    assert.deepEqual(await state(), [true, 0]);
    await sleep(20000); // musikfältet sparar var 15:e sekund medan boken spelas
    assert.deepEqual(await state(), [true, 0], 'fortfarande utläst 20 s senare');
    assert.ok(!(await listening()).includes(key), 'kortet kommer inte tillbaka');
    assert.equal(await barOpen(), false, 'spelaren är stängd');

    // 2. Ångra (toasten är kvar några sekunder): läget före tillbaka, positionen där boken var när den markerades
    assert.equal((await srv.req(`/api/audiobooks/book/${id}/progress`, { method: 'POST', body: { position: 150 } })).status, 200);
    await playBook();
    await home();
    await choose(p, key, 'Markera som färdig');
    assert.equal(await barOpen(), false);
    await undo(p);
    const [fin, pos] = await state();
    assert.equal(fin, false); assert.ok(pos >= 150 && pos < 200, `positionen efter Ångra: ${pos}`);
    assert.ok((await listening()).includes(key));
    assert.ok((await shelfKeys(p)).includes(key), 'kortet tillbaka efter Ångra');

    // 3. Markera som ej påbörjad medan boken spelas
    await playBook();
    await home();
    await choose(p, key, 'Markera som ej påbörjad');
    assert.deepEqual(await state(), [false, 0]);
    await sleep(20000);
    assert.deepEqual(await state(), [false, 0], 'fortfarande ej påbörjad 20 s senare');
    assert.ok(!(await listening()).includes(key));
    assert.equal(await barOpen(), false);

    // 4. Boksidans Markera som utläst medan boken spelas
    assert.equal((await srv.req(`/api/audiobooks/book/${id}/progress`, { method: 'POST', body: { position: 150 } })).status, 200);
    await playBook();
    await p.click('#bdone');
    await p.waitForSelector('#bundone');
    assert.deepEqual(await state(), [true, 0]);
    await sleep(20000);
    assert.deepEqual(await state(), [true, 0], 'boksidans val står kvar 20 s senare');
    assert.equal(await barOpen(), false);
    assert.deepEqual(errors, []);
  } finally { await close(); }
});
