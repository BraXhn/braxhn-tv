// Bytet till hemadressen med engångskod (web/js/views/login.js homeLogin, #/login/home/<kod>[/<sida>]) i riktig Chrome.
// Windows-appen och Mitt konto byter till serverns hemadress med en engångskod. Koden kan ta med sidan man var på
// (urlkodad), så att man hamnar där efter inloggningen i stället för på startsidan. Bara en sida i appen (#/…) godtas –
// aldrig en annan adress, inloggningen eller profilvalet. Hoppas över utan Google Chrome eller Playwright.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startServer, PW } from './media/server.mjs';
import { freePort } from './helpers/port.js';
import { CHROME, chromium, launchChrome, loginPage } from './helpers/chrome.js';

const skip = !CHROME ? 'Google Chrome saknas' : !chromium ? 'Playwright saknas' : false;
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'bxtv-handoff-'));
let srv, browser;

before(async () => {
  if (skip) return;
  fs.mkdirSync(path.join(ROOT, 'media'), { recursive: true });
  // En hemadress måste vara känd för engångskoden (servern själv nås här på 127.0.0.1, som räknas som hemnätet)
  srv = await startServer({ root: ROOT, media: path.join(ROOT, 'media'), port: await freePort(),
    env: { NODE_ENV: 'test', TMDB_API_KEY: '', WATCH_FILES: '0', HWACCEL: 'none', LOCAL_DETECT: '0', LOCAL_URL: 'http://192.168.1.10:8420' } });
  const r = await srv.req('/api/setup', { method: 'POST', body: { name: 'admin', password: PW } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  browser = await launchChrome();
});
after(async () => { await browser?.close(); await srv?.stop(); fs.rmSync(ROOT, { recursive: true, force: true }); });

const code = (pg) => pg.evaluate(async () => (await (await fetch('/api/local/handoff', { method: 'POST' })).json()).code);
const landed = async (pg) => {
  await pg.waitForFunction(() => !location.hash.startsWith('#/login') && document.querySelector('#main')?.getAttribute('aria-busy') !== 'true', null, { timeout: 15000 });
  return pg.evaluate(() => ({ hash: location.hash, origin: location.origin }));
};

test('engångskoden tar med sidan man var på', { skip }, async () => {
  const pub = await loginPage(browser, srv.base);
  try {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const pg = await ctx.newPage();
    try {
      // Inte inloggad här: koden löses in och man hamnar på sidan, inte på startsidan
      await pg.goto(`${srv.base}/#/login/home/${await code(pub.p)}/${encodeURIComponent('#/lib/1?genre=Drama')}`);
      assert.deepEqual(await landed(pg), { hash: '#/lib/1?genre=Drama', origin: srv.base });
      assert.equal((await pg.evaluate(async () => (await (await fetch('/api/status')).json()).user?.name)), 'admin', 'inloggad med koden');
      // Redan inloggad (appen bytte igen): samma sida direkt, koden behövs inte
      await pg.goto(`${srv.base}/#/login/home/${'a'.repeat(64)}/${encodeURIComponent('#/account')}`);
      assert.equal((await landed(pg)).hash, '#/account');
      // Utan sida (äldre app, Mitt konto): startsidan som förut
      await pg.goto(`${srv.base}/#/login/home/${'a'.repeat(64)}`);
      assert.equal((await landed(pg)).hash, '#/');
      // Inloggad här med en annan profil (barnprofilen tittar på den publika adressen, en vuxen är inloggad här):
      // koden gäller, så profilen blir densamma som på den publika adressen – inte den som råkade vara inloggad här
      const kid = await pub.p.evaluate(async () => {
        const post = (u, b) => fetch(u, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }).then(r => r.json());
        await post('/api/profiles', { name: 'Barn', maxAge: 7 });
        const id = (await (await fetch('/api/profiles')).json()).profiles.find(p => p.name === 'Barn')?.id;
        return { id, sw: await post('/api/profiles/switch', { id }) };
      });
      assert.ok(kid.id && kid.sw.ok, JSON.stringify(kid));
      await pg.goto(`${srv.base}/#/login/home/${await code(pub.p)}/${encodeURIComponent('#/account')}`);
      assert.equal((await landed(pg)).hash, '#/account');
      assert.equal((await pg.evaluate(async () => (await (await fetch('/api/status')).json()).user?.name)), 'Barn', 'samma profil som på den publika adressen');
      // Profilen tas bort igen (nästa test räknar med en enda profil: startsidan, inte profilvalet)
      const adm = await loginPage(browser, srv.base);
      try { assert.equal(await adm.p.evaluate(async (id) => (await fetch('/api/profiles/' + id, { method: 'DELETE' })).status, kid.id), 200); } finally { await adm.close(); }
    } finally { await ctx.close(); }
  } finally { await pub.close(); }
});

test('bara en sida i appen godtas – aldrig en annan adress eller inloggningen', { skip }, async () => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const pg = await ctx.newPage();
  try {
    const pub = await loginPage(browser, srv.base);
    await pg.goto(`${srv.base}/#/login/home/${await code(pub.p)}`);
    await pub.close();
    assert.equal((await landed(pg)).hash, '#/');
    for (const back of ['https://evil.example/', '//evil.example', 'javascript:alert(1)', '#//evil.example', '#/login', '#/login/home/' + 'b'.repeat(64),
      '#/profiles', '#/invite/abc', '#/item/1#x', '#/item 1', '#/' + 'x'.repeat(600), '%E0%A4%A']) {
      await pg.goto(`${srv.base}/#/item/1`);
      await pg.goto(`${srv.base}/#/login/home/${'a'.repeat(64)}/${encodeURIComponent(back)}`);
      assert.deepEqual(await landed(pg), { hash: '#/', origin: srv.base }, back);
    }
  } finally { await ctx.close(); }
});

test('någon annans länk byter inte konto utan att man sagt ja', { skip }, async () => {
  const adm = await loginPage(browser, srv.base);
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  try {
    for (const name of ['avsändare', 'mottagare']) {
      assert.equal(await adm.p.evaluate(async ([name, password]) => (await fetch('/api/users', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, password }) })).status, [name, PW]), 200);
    }
    const login = (pg, name) => pg.evaluate(async ([name, password]) => (await fetch('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, password }) })).status, [name, PW]);
    const who = (pg) => pg.evaluate(async () => (await (await fetch('/api/status')).json()).user?.name);
    const other = await browser.newContext(), op = await other.newPage();
    await op.goto(srv.base + '/'); assert.equal(await login(op, 'avsändare'), 200);
    const c = await code(op); await other.close();
    const pg = await ctx.newPage();
    await pg.goto(srv.base + '/'); assert.equal(await login(pg, 'mottagare'), 200);
    const link = `${srv.base}/#/login/home/${c}/${encodeURIComponent('#/account')}`;
    const ask = async (answer) => {
      await pg.goto('about:blank'); await pg.goto(link);
      const dlg = pg.locator('[role=dialog], dialog[open], [role=alertdialog]').last();
      await dlg.waitFor({ timeout: 15000 });
      assert.match(await dlg.textContent(), /avsändare/);
      await dlg.getByRole('button', { name: answer, exact: true }).click();
      await landed(pg);
    };
    await ask('Avbryt'); assert.equal(await who(pg), 'mottagare');
    await ask('Byt konto'); assert.equal(await who(pg), 'avsändare');
  } finally { await ctx.close(); await adm.close(); }
});
