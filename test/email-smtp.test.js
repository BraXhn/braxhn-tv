// E-post över SMTP (server/mail/smtp.js) och meddelandets format (server/mail/mime.js) mot en låtsas-SMTP-server på
// localhost – inga riktiga e-posttjänster. Okrypterad väg (relä i hemnätet), STARTTLS och implicit TLS med ett
// självsignerat certifikat som skapas i testet (hoppas över utan openssl), AUTH PLAIN/LOGIN/XOAUTH2, att inget lösenord
// skickas okrypterat, punkt-stuffing, MIME (UTF-8, quoted-printable, base64, multipart), Message-ID, Date och felen.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import * as mime from '../server/mail/mime.js';
import * as smtp from '../server/mail/smtp.js';
import { fakeSmtp } from './helpers/fakesmtp.js';
import { tmpDir } from './helpers/tmp.js';
import { freePort } from './helpers/port.js';

const DIR = tmpDir('bxtv-smtp-');
let CERT = null;
try {
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', path.join(DIR, 'k.pem'), '-out', path.join(DIR, 'c.pem'), '-days', '1', '-subj', '/CN=localhost',
    '-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1'], { stdio: 'ignore', timeout: 30000 });
  CERT = { key: fs.readFileSync(path.join(DIR, 'k.pem')), cert: fs.readFileSync(path.join(DIR, 'c.pem')) };
} catch {}
const noTls = CERT ? false : 'openssl saknas – TLS-delen hoppas över';
const servers = [];
async function start(opts) {
  const s = fakeSmtp(opts), port = await freePort(1);
  await new Promise(r => s.listen(port, '127.0.0.1', r));
  servers.push(s);
  return { s, port };
}
after(() => { for (const s of servers) s.close(); });

const FROM = { address: 'support@braxhn.net', name: 'BraXhn TV' };
const sample = () => mime.build({ from: FROM, to: 'Anna@Example.se', subject: 'Ärende #12 – svar från teamet', replyTo: 'support+t12-3-abc@braxhn.net',
  text: 'Hej Anna!\n.En rad som börjar med punkt\n..och två\nÅÄÖ åäö € – "citat" ' + 'lång text '.repeat(20),
  html: '<p>Hej <b>Anna</b>!</p>\n.punkt', images: [{ cid: 'logo', type: 'image/png', data: Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]) }],
  headers: { 'List-Unsubscribe': '<https://tv.example.se/api/email/unsubscribe/1.support.abc>', 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click', 'X-Ond': 'a\r\nBcc: hacker@evil.test' } });

/** Avkodar quoted-printable (för kontrollen) */
const unqp = (s) => Buffer.from(s.replace(/=\r\n/g, '').replace(/=([0-9A-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))), 'latin1').toString('utf8');

test('MIME: rubriker kodade, inga radbrytningar från värden, Message-ID, Date, multipart med text, html och inbäddad bild', () => {
  const m = sample();
  const head = m.raw.split('\r\n\r\n')[0];
  assert.match(head, /^From: BraXhn TV <support@braxhn\.net>$/m);
  assert.match(head, /^To: <anna@example\.se>$/m, 'mottagaren med små bokstäver');
  assert.match(head, /^Reply-To: <support\+t12-3-abc@braxhn\.net>$/m);
  assert.match(head, /^Subject: =\?UTF-8\?B\?/m, 'ämnet med å/ä/ö som encoded word');
  assert.equal(mime.decodeWords(/^Subject: (.*(?:\r\n .*)*)/m.exec(head)[1].replace(/\r\n /g, ' ')), 'Ärende #12 – svar från teamet');
  assert.match(head, /^Date: \w{3}, \d{2} \w{3} \d{4} \d{2}:\d{2}:\d{2} [+-]\d{4}$/m);
  assert.match(head, /^Message-ID: <[\w.]+@braxhn\.net>$/m);
  assert.match(head, /^List-Unsubscribe-Post: List-Unsubscribe=One-Click$/m);
  assert.doesNotMatch(m.raw, /^Bcc:/m, 'en radbrytning i ett värde blir aldrig en egen rubrik');
  assert.match(head, /^Content-Type: multipart\/alternative; boundary="=_bx[0-9a-f]+"$/m);
  assert.match(m.raw, /Content-Type: text\/plain; charset=utf-8\r\nContent-Transfer-Encoding: quoted-printable/);
  assert.match(m.raw, /Content-Type: multipart\/related;/);
  assert.match(m.raw, /Content-ID: <logo>\r\nContent-Disposition: inline; filename="logo\.png"\r\n\r\niVBORwECAw==/);
  for (const l of m.raw.split('\r\n')) assert.ok(l.length <= 78 || /^[A-Za-z-]+: /.test(l) === false && l.length <= 998, `rad för lång: ${l.slice(0, 40)}… (${l.length})`);
  const text = m.raw.split('quoted-printable\r\n\r\n')[1].split('\r\n--=_bx')[0];
  for (const l of text.split('\r\n')) assert.ok(l.length <= 76, 'quoted-printable högst 76 tecken per rad');
  assert.equal(unqp(text).replace(/\r\n/g, '\n'), 'Hej Anna!\n.En rad som börjar med punkt\n..och två\nÅÄÖ åäö € – "citat" ' + 'lång text '.repeat(20));
  assert.throws(() => mime.build({ from: FROM, to: 'inte en adress', subject: 'x', text: 'x' }), /Ogiltig mottagaradress/);
  assert.equal(mime.mailbox('a@b.se', 'Anna "A" Andersson'), '"Anna \\"A\\" Andersson" <a@b.se>');
});

test('SMTP utan kryptering (relä i hemnätet): kuvert, punkt-stuffing och samma bytes som byggdes', async () => {
  const { s, port } = await start({});
  const m = sample();
  const r = await smtp.send({ host: '127.0.0.1', port, security: 'none', from: FROM.address, to: m.to, raw: m.raw });
  assert.deepEqual(r.accepted, ['anna@example.se']);
  assert.equal(s.mails.length, 1);
  const got = s.mails[0];
  assert.equal(got.from, 'support@braxhn.net');
  assert.deepEqual(got.to, ['anna@example.se']);
  assert.match(got.raw, /\r\n\.\.En rad som b=C3=B6rjar med punkt\r\n\.\.\.och tv=C3=A5/, 'rader som börjar med punkt fick en punkt till på vägen');
  assert.equal(got.data + '\r\n', m.raw, 'mottagaren får exakt meddelandet');
  assert.ok(s.sessions[0].commands.includes('QUIT'));
  assert.match(s.sessions[0].helo, /\./, 'EHLO med ett namn med punkt');
});

test('SMTP: lösenord skickas aldrig okrypterat, och STARTTLS krävs när det är valt', async () => {
  const { port } = await start({ user: 'u', pass: 'p', authPlain: true });
  await assert.rejects(smtp.send({ host: '127.0.0.1', port, security: 'none', user: 'u', pass: 'hemligt-lösen', from: FROM.address, to: ['a@b.se'], raw: sample().raw }),
    (e) => /kräver kryptering/.test(e.message) && !e.message.includes('hemligt'));
  await assert.rejects(smtp.send({ host: '127.0.0.1', port, security: 'starttls', user: 'u', pass: 'p', from: FROM.address, to: ['a@b.se'], raw: sample().raw }), /erbjuder inte STARTTLS/);
});

test('SMTP med STARTTLS (587) och AUTH PLAIN, LOGIN och XOAUTH2 – självsignerat certifikat', { skip: noTls }, async () => {
  const { s, port } = await start({ tls: CERT, user: 'konto@braxhn.net', pass: 'Rätt-lösen!', token: 'tok123' });
  const base = { host: '127.0.0.1', port, security: 'starttls', ca: CERT.cert, servername: 'localhost', from: FROM.address, to: ['a@b.se'], raw: sample().raw };
  await smtp.send({ ...base, user: 'konto@braxhn.net', pass: 'Rätt-lösen!' });
  assert.deepEqual(s.mails.at(-1).auth, { mech: 'PLAIN', user: 'konto@braxhn.net' });
  assert.ok(s.sessions.at(-1).commands.indexOf('STARTTLS') < s.sessions.at(-1).commands.indexOf('AUTH PLAIN …'), 'inloggningen efter STARTTLS');
  await smtp.send({ ...base, user: 'konto@braxhn.net', accessToken: 'tok123' });
  assert.equal(s.mails.at(-1).auth.mech, 'XOAUTH2');
  await assert.rejects(smtp.send({ ...base, user: 'konto@braxhn.net', pass: 'fel' }), (e) => /godtog inte användarnamnet eller lösenordet \(535\)/.test(e.message) && !/fel\b/.test(e.message.replace('felet', '')));
  // Utan vår CA: certifikatet godkänns inte (kontrollen är på som standard)
  await assert.rejects(smtp.send({ ...base, ca: undefined, user: 'konto@braxhn.net', pass: 'Rätt-lösen!' }), /certifikat godkändes inte/);
  // Bara LOGIN erbjuds
  const l = await start({ tls: CERT, user: 'x', pass: 'y', mechs: 'LOGIN' });
  await smtp.send({ ...base, port: l.port, user: 'x', pass: 'y' });
  assert.equal(l.s.mails.at(-1).auth.mech, 'LOGIN');
});

test('SMTP med implicit TLS (465)', { skip: noTls }, async () => {
  const { s, port } = await start({ tls: CERT, implicit: true, user: 'u@x.se', pass: 'p' });
  await smtp.send({ host: '127.0.0.1', port, security: 'tls', ca: CERT.cert, servername: 'localhost', user: 'u@x.se', pass: 'p', from: FROM.address, to: ['a@b.se'], raw: sample().raw });
  assert.equal(s.mails.length, 1);
  assert.equal(s.mails[0].auth.user, 'u@x.se');
});

test('SMTP: tydliga fel för fel port, nekad mottagare, applösenord och en server som inte svarar', async () => {
  const free = await freePort(1);
  await assert.rejects(smtp.send({ host: '127.0.0.1', port: free, security: 'none', from: FROM.address, to: ['a@b.se'], raw: 'x' }), /tar inte emot anslutningar – kontrollera adress och port/);
  const { port } = await start({ reject: { rcpt: 'finns.inte@b.se' } });
  await assert.rejects(smtp.send({ host: '127.0.0.1', port, security: 'none', from: FROM.address, to: ['finns.inte@b.se'], raw: sample().raw }), (e) => /godtog inte mottagaren/.test(e.message) && e.permanent === true);
  if (CERT) {
    const g = await start({ tls: CERT, user: 'u', pass: 'p', reject: { auth: '534 5.7.9 Application-specific password required' } });
    await assert.rejects(smtp.send({ host: '127.0.0.1', port: g.port, security: 'starttls', ca: CERT.cert, servername: 'localhost', user: 'u', pass: 'p', from: FROM.address, to: ['a@b.se'], raw: 'x' }), /applösenord/);
  }
  // En server som tar emot anslutningen men aldrig hälsar: tidsgränsen ger ett svar (kortad i testet)
  const net = await import('node:net');
  const mute = net.createServer(() => {}); const mp = await freePort(1);
  await new Promise(r => mute.listen(mp, '127.0.0.1', r)); servers.push(mute);
  await assert.rejects(smtp.send({ host: '127.0.0.1', port: mp, security: 'tls', timeoutMs: 400, from: FROM.address, to: ['a@b.se'], raw: 'x' }), /svarar inte/);
  await assert.rejects(smtp.send({ host: '127.0.0.1', port: mp, security: 'none', timeoutMs: 400, from: FROM.address, to: ['a@b.se'], raw: 'x' }), /svarar inte/);
});

test('punkt-stuffing och radslut: varje rad CRLF, punkt först får en punkt till, slutet .', () => {
  assert.equal(smtp.dotStuff('a\n.b\r\n..c'), 'a\r\n..b\r\n...c\r\n.\r\n');
  assert.equal(smtp.dotStuff('.\r\n'), '..\r\n.\r\n');
});
