// Felmeddelanden i driften på enkel svenska som säger vad man ska göra, i stället för ffmpegs eller filsystemets råa
// text: strömfel för live-TV och inspelningar (iptv/net.js streamReason), en målmapp för den externa säkerhetskopian som
// inte går att skriva i (offsite.js folderError) och att ett sådant fel också översätts inuti en längre text (i18n.js).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'bxtv-driftfel-'));
process.env.CONFIG_DIR = path.join(ROOT, 'config');
fs.mkdirSync(process.env.CONFIG_DIR, { recursive: true });
const { setSetting } = await import('../server/db.js');
const net = await import('../server/iptv/net.js');
const offsite = await import('../server/offsite.js');
const i18n = await import('../server/i18n.js');
after(() => fs.rmSync(ROOT, { recursive: true, force: true }));

test('strömfel från ffmpeg blir svenska texter med en åtgärd, och adresser följer inte med', () => {
  const r = net.streamReason;
  assert.match(r('http://iptv.example.com/live/user/pass/3.ts: Server returned 404 Not Found'), /^Kanalen finns inte hos leverantören \(404\)\. Uppdatera kanallistan/);
  assert.match(r('Error opening input files: Server returned 404 Not Found'), /\(404\)/);
  assert.match(r('Server returned 403 Forbidden (access denied)'), /^Leverantören nekade strömmen \(403\)\. Kontrollera inloggningen/);
  assert.match(r('Server returned 401 Unauthorized (authorization failed)'), /\(401\)/);
  assert.match(r('Server returned 5XX Server Error reply'), /^Leverantörens server svarar med ett fel/);
  assert.match(r('Server returned 4XX Client Error, but not one of 40{0,1,3,4}'), /fel 4XX/);
  assert.match(r('Connection to tcp://x:80 failed: Connection timed out'), /^Kanalen svarar inte/);
  assert.match(r('Connection to tcp://x:80 failed: Connection refused'), /^Kanalens server tar inte emot/);
  assert.match(r('Failed to resolve hostname nowhere.invalid: Name or service not known'), /går inte att slå upp/);
  assert.match(r('pipe:0: Invalid data found when processing input'), /^Strömmen går inte att läsa/);
  // Okända fel lämnas (utan inloggning i adressen)
  assert.equal(r('http://u:p@host.example/x.ts: något annat'), 'host.example/…: något annat');
  assert.equal(r('ffmpeg kunde inte startas: spawn ffmpeg ENOENT'), 'ffmpeg kunde inte startas: spawn ffmpeg ENOENT');
  assert.equal(r(''), '');
});

test('extern säkerhetskopia: en mapp som inte går att skriva i ger en svensk förklaring, inte ENOENT', async () => {
  setSetting('offsite_kind', 'folder'); setSetting('offsite_pass', 'en-lång-lösenfras-123');
  const ro = fs.existsSync('/proc/self') ? '/proc' : null;
  if (ro) {
    setSetting('offsite_dir', ro);
    await assert.rejects(offsite.test(), (e) => { assert.doesNotMatch(e.message, /ENOENT|EACCES|EROFS|no such file/); assert.match(e.message, /^Mappen \/proc /); return true; });
  }
  assert.equal(offsite.folderError(Object.assign(new Error('x'), { code: 'EACCES' }), '/backup').message,
    'Mappen /backup går inte att skriva i – ge containerns användare (PUID/PGID) skrivrätt till den');
  assert.match(offsite.folderError(Object.assign(new Error('x'), { code: 'EROFS' }), '/backup').message, /skrivskyddad/);
  assert.match(offsite.folderError(Object.assign(new Error('x'), { code: 'ENOSPC' }), '/backup').message, /full/);
  const other = new Error('annat'); assert.equal(offsite.folderError(other, '/backup'), other);
  // En mapp som fungerar
  setSetting('offsite_dir', ROOT);
  assert.equal(await offsite.test(), true);
  setSetting('offsite_kind', 'none');
});

test('engelska: ett känt fel inuti en längre text översätts också', () => {
  const sv = 'Kanalen kunde inte startas: Kanalen finns inte hos leverantören (404). Uppdatera kanallistan eller kontrollera adressen.';
  assert.equal(i18n.trMessage('en', sv), 'The channel could not be started: The channel does not exist at the provider (404). Refresh the channel list or check the address.');
  assert.equal(i18n.trMessage('en', 'Kanalen kunde inte startas: något okänt'), 'The channel could not be started: något okänt');
  // Även ett strömfel som själv har en platshållare (403, 4XX), och i inspelningslistans "försöker igen (…)"
  assert.equal(i18n.trMessage('en', 'Kanalen kunde inte startas: Leverantören nekade strömmen (403). Kontrollera inloggningen och abonnemanget hos leverantören.'),
    'The channel could not be started: The provider refused the stream (403). Check the sign-in and subscription with the provider.');
  assert.equal(i18n.trMessage('en', 'Strömmen bröts – försöker igen (Leverantören svarade med fel 4XX. Kontrollera adressen i kanallistan.)'),
    'The stream was lost – trying again (The provider answered with error 4XX. Check the address in the channel list.)');
  assert.equal(i18n.trMessage('en', 'Mappen /proc går inte att skriva i – välj en mapp som är mappad från Unraid, t.ex. /backup'),
    'The folder /proc cannot be written to – choose a folder that is mapped from Unraid, e.g. /backup');
  assert.equal(i18n.trMessage('en', 'Adressen ska börja med http:// eller https://'), 'The address must start with http:// or https://');
  assert.equal(i18n.trMessage('sv', sv), sv);
});
