// Profil-PIN i Chromium (Playwright): "Vem tittar?" → profil med PIN. Fältet ska ge sifferknappsatsen på telefonen
// (type="text" + inputmode="numeric" + pattern, inte type="password"), dölja siffrorna, ta bara emot siffror (även
// när man klistrar in) och högst 8. Fel PIN frågar igen, rätt PIN byter profil. Samma fält när man skapar en profil
// under Konto. SHOTS=<mapp> sparar skärmbilder (telefon 390×844 och dator). Hoppas över om Playwright saknas.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startServer, PW } from './media/server.mjs';

let chromium = null;
for (const p of [process.env.PLAYWRIGHT, '/opt/node22/lib/node_modules/playwright/index.mjs'].filter(Boolean)) {
  try { ({ chromium } = await import(p)); break; } catch {}
}
const skip = !chromium ? 'Playwright saknas' : false;
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'bxtv-webpin-'));
const MEDIA = path.join(ROOT, 'media');
const SHOTS = process.env.SHOTS || '';
let srv, browser;

before(async () => {
  if (skip) return;
  fs.mkdirSync(path.join(MEDIA, 'Filmer'), { recursive: true });
  srv = await startServer({ root: ROOT, media: MEDIA, env: { TMDB_API_KEY: '', WATCH_FILES: '0' } });
  await srv.setup();
  const r = await srv.req('/api/profiles', { method: 'POST', body: { name: 'Kim', pin: '4711' } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); await srv?.stop(); fs.rmSync(ROOT, { recursive: true, force: true }); });

async function open(viewport, mobile) {
  const ctx = await browser.newContext({ viewport, ...(mobile ? { hasTouch: true, isMobile: true } : {}), permissions: ['clipboard-read', 'clipboard-write'] });
  // Egen inloggning per sida: profilbytet avslutar sessionen det gjordes från
  const lr = await fetch(srv.base + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'admin', password: PW }) });
  await ctx.addCookies([{ name: 'kt', value: /kt=([0-9a-f]+)/.exec(lr.headers.get('set-cookie'))[1], url: srv.base }]);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  return { page, errors, close: () => ctx.close() };
}

for (const [name, viewport, mobile] of [['telefon', { width: 390, height: 844 }, true], ['dator', { width: 1280, height: 800 }, false]]) {
  test(`PIN för profilbyte (${name}): sifferknappsats, bara siffror, döljs`, { skip, timeout: 60000 }, async () => {
    const { page, errors, close } = await open(viewport, mobile);
    try {
      await page.goto(srv.base + '/#/profiles');
      await page.click('.pcard:has-text("Kim")');
      const pin = page.locator('dialog input.pin-input');
      await pin.waitFor();
      const a = await pin.evaluate(el => ({ type: el.type, im: el.inputMode, pattern: el.pattern, auto: el.autocomplete, max: el.maxLength,
        sec: getComputedStyle(el).webkitTextSecurity, focused: document.activeElement === el }));
      assert.equal(a.type, 'text', 'type="password" ger hela tangentbordet i Safari');
      assert.equal(a.im, 'numeric');
      assert.equal(a.pattern, '[0-9]{4,8}');
      assert.equal(a.auto, 'off');
      assert.equal(a.max, 8);
      assert.equal(a.sec, 'disc', 'siffrorna ska visas som punkter');
      assert.ok(a.focused, 'fältet har fokus när dialogen öppnas');
      // Bokstäver och tecken försvinner direkt
      await pin.pressSequentially('1a2-b3 4');
      assert.equal(await pin.inputValue(), '1234');
      // Inklistrat: bara siffrorna, högst 8
      await pin.fill('');
      await page.evaluate(() => { const el = document.querySelector('dialog input.pin-input'); const dt = new DataTransfer(); dt.setData('text/plain', '12 34-56 78 99');
        el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); });
      assert.equal(await pin.inputValue(), '12345678');
      await pin.press('9');
      assert.equal(await pin.inputValue(), '12345678', 'högst 8 siffror');
      if (SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: path.join(SHOTS, `pin-${name}.png`) }); }
      // Fel PIN: frågar igen
      await pin.fill('1234'); await pin.press('Enter');
      await page.waitForFunction(() => /Fel PIN/.test(document.querySelector('dialog')?.textContent || ''));
      if (SHOTS) { await page.waitForTimeout(500); await page.screenshot({ path: path.join(SHOTS, `pin-${name}-fel.png`) }); }
      const again = page.locator('dialog input.pin-input');
      assert.equal(await again.inputValue(), '', 'fältet är tomt efter fel PIN');
      // För kort PIN stoppas i webbläsaren (inget anrop)
      await again.fill('47'); await again.press('Enter');
      assert.equal(await page.locator('dialog input.pin-input').evaluate(el => el.validity.patternMismatch), true);
      await again.fill('4711'); await again.press('Enter');
      await page.waitForFunction(() => !location.hash.includes('profiles') && !document.querySelector('dialog'), null, { timeout: 15000 });
      const st = await page.evaluate(() => fetch('/api/status').then(r => r.json()));
      assert.equal(st.user?.name, 'Kim', JSON.stringify(st.user));
      assert.deepEqual(errors, []);
    } finally { await close(); }
  });
}

test('PIN när en profil skapas under Konto: samma sifferfält', { skip, timeout: 60000 }, async () => {
  const { page, errors, close } = await open({ width: 390, height: 844 }, true);
  try {
    await page.goto(srv.base + '/#/account');
    const pp = page.locator('#pp');
    await pp.waitFor();
    assert.equal(await pp.evaluate(el => el.type), 'text');
    assert.equal(await pp.evaluate(el => el.inputMode), 'numeric');
    await pp.pressSequentially('9x8y7z6');
    assert.equal(await pp.inputValue(), '9876');
    assert.deepEqual(errors, []);
  } finally { await close(); }
});
