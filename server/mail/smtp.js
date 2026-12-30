// En liten SMTP-klient (RFC 5321) utan beroenden, för vilken e-posttjänst som helst: Brevo, SMTP2GO, Gmail med
// applösenord, en egen server. node:net och node:tls räcker:
//
// - security 'starttls' (port 587): vanlig anslutning, EHLO, STARTTLS, EHLO igen – servern MÅSTE erbjuda STARTTLS,
//   annars skickas ingenting (ett lösenord går aldrig okrypterat). 'tls' (port 465): krypterat från början.
//   'none': bara för en relä-server i hemnätet utan inloggning (AUTH vägras utan kryptering).
// - Inloggning: AUTH PLAIN eller LOGIN (det servern erbjuder), eller XOAUTH2 med en åtkomsttoken (Gmail/Microsoft).
// - Punkt-stuffing (en rad som börjar med "." får en punkt till) och CRLF i DATA, tidsgränser för anslutning och
//   varje svar, och fel som säger vad man ska göra (smtpError nedan). Lösenordet skrivs aldrig i fel eller logg.
import net from 'node:net';
import tls from 'node:tls';
import os from 'node:os';

export const SECURITY = ['starttls', 'tls', 'none'];
const CONNECT_DEFAULT = 15000, REPLY_MS = 30000, DATA_MS = 120000;

const err = (message, extra = {}) => Object.assign(new Error(message), { mail: true, ...extra });
/** Ett begripligt fel (svenska) för ett SMTP-svar eller ett nätfel */
export function smtpError(e, ctx = {}) {
  if (e?.mail) return e;
  const code = e?.code || '';
  const where = ctx.host ? `${ctx.host}:${ctx.port}` : 'e-postservern';
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return err(`Hittar inte e-postservern ${ctx.host || ''} – kontrollera adressen`.replace('  ', ' '));
  if (code === 'ECONNREFUSED') return err(`E-postservern ${where} tar inte emot anslutningar – kontrollera adress och port (vanligt: 587 med STARTTLS eller 465 med TLS)`);
  if (code === 'ETIMEDOUT' || code === 'ETIMEOUT' || e?.timeout) return err(`E-postservern ${where} svarar inte – kontrollera adress, port och att servern får nå internet`);
  if (code === 'ECONNRESET' || code === 'EPIPE') return err(`E-postservern ${where} stängde anslutningen – kontrollera port och krypteringsläge (587 = STARTTLS, 465 = TLS)`);
  if (/CERT|SELF_SIGNED|UNABLE_TO_VERIFY|ERR_TLS_CERT/.test(code) || /certificate/i.test(e?.message || '')) return err('E-postserverns certifikat godkändes inte – kontrollera adressen (den ska stå i certifikatet), eller stäng av kontrollen av certifikat för en egen server');
  if (/wrong version number|packet length too long|unknown protocol/i.test(e?.message || '')) return err('Fel krypteringsläge för porten – 587 använder STARTTLS och 465 TLS');
  return err(`Kunde inte skicka via ${where}: ${String(e?.message || e).slice(0, 200)}`);
}
/** Fel för ett svar från servern (kod + text, utan något vi skickat) */
function replyError(r, step) {
  const text = r.lines.join(' ').slice(0, 200);
  if (step === 'auth') {
    if (r.code === 534 || /application-specific|app password|InvalidSecondFactor/i.test(text)) return err('E-postservern kräver ett applösenord – skapa ett hos tjänsten (för Gmail: Google-konto → Säkerhet → Applösenord) och använd det i stället för det vanliga lösenordet', { code: r.code });
    if (/basic authentication is disabled|SmtpClientAuthentication is disabled/i.test(text)) return err('Inloggning med lösenord är avstängd för den här brevlådan (Microsoft 365). Använd Microsoft 365 som leverantör i stället för SMTP', { code: r.code });
    return err(`E-postservern godtog inte användarnamnet eller lösenordet (${r.code}) – kontrollera dem`, { code: r.code });
  }
  if (step === 'from') return err(`E-postservern godtog inte avsändaren (${r.code} ${text}) – avsändaradressen måste vara en som kontot får skicka från`, { code: r.code });
  if (step === 'rcpt') return err(`E-postservern godtog inte mottagaren (${r.code} ${text})`, { code: r.code, permanent: r.code >= 500 });
  return err(`E-postservern svarade ${r.code}: ${text}`, { code: r.code, permanent: r.code >= 500 && r.code !== 552 });
}

/** Punkt-stuffing (RFC 5321 4.5.2) och CRLF på varje rad; meddelandet avslutas med CRLF.CRLF */
export function dotStuff(raw) {
  const s = String(raw).replace(/\r?\n/g, '\r\n');
  return (s.endsWith('\r\n') ? s : s + '\r\n').replace(/(^|\r\n)\./g, '$1..') + '.\r\n';
}

/** Läser svar (flera rader "250-…" och sista "250 …") från en socket */
class Reader {
  constructor(sock) {
    this.buf = ''; this.lines = []; this.waiting = null; this.error = null; this.ended = false;
    this.attach(sock);
  }
  attach(sock) {
    this.sock = sock;
    sock.setEncoding('utf8');
    sock.on('data', (d) => { this.buf += d; if (this.buf.length > 1 << 20) this.fail(err('E-postservern skickade för mycket på en gång')); this.pump(); });
    sock.on('error', (e) => this.fail(e));
    sock.on('close', () => { this.ended = true; this.fail(Object.assign(new Error('Anslutningen stängdes'), { code: 'ECONNRESET' })); });
  }
  detach() { this.sock.removeAllListeners('data'); this.sock.removeAllListeners('error'); this.sock.removeAllListeners('close'); }
  fail(e) { if (!this.error) this.error = e; if (this.waiting) { const w = this.waiting; this.waiting = null; clearTimeout(w.t); w.no(e); } }
  pump() {
    let i;
    while ((i = this.buf.indexOf('\n')) >= 0) {
      const line = this.buf.slice(0, i).replace(/\r$/, ''); this.buf = this.buf.slice(i + 1);
      const m = /^(\d{3})([ -])(.*)$/.exec(line);
      if (!m) { this.fail(err('E-postservern svarade inte som en SMTP-server – kontrollera adress och port')); return; }
      this.lines.push(m[3]);
      if (m[2] === ' ') {
        const r = { code: +m[1], lines: this.lines }; this.lines = [];
        if (this.waiting) { const w = this.waiting; this.waiting = null; clearTimeout(w.t); w.ok(r); }
        else (this.queue ||= []).push(r);
      }
    }
  }
  next(ms = REPLY_MS) {
    if (this.queue?.length) return Promise.resolve(this.queue.shift());
    if (this.error) return Promise.reject(this.error);
    return new Promise((ok, no) => {
      const t = setTimeout(() => { this.waiting = null; no(Object.assign(new Error('timeout'), { timeout: true })); }, ms);
      this.waiting = { ok, no, t };
    });
  }
}

function connect({ host, port, security, tlsVerify = true, ca, servername, timeoutMs }) {
  const CONNECT_MS = timeoutMs || CONNECT_DEFAULT;
  return new Promise((ok, no) => {
    const opts = { host, port };
    const s = security === 'tls'
      ? tls.connect({ ...opts, servername: servername || (net.isIP(host) ? undefined : host), rejectUnauthorized: tlsVerify, ...(ca ? { ca } : {}), minVersion: 'TLSv1.2' })
      : net.connect(opts);
    const t = setTimeout(() => { s.destroy(); no(Object.assign(new Error('timeout'), { timeout: true })); }, CONNECT_MS);
    s.once(security === 'tls' ? 'secureConnect' : 'connect', () => { clearTimeout(t); s.removeAllListeners('error'); ok(s); });
    s.once('error', (e) => { clearTimeout(t); no(e); });
  });
}
function upgrade(sock, { host, tlsVerify = true, ca, servername, timeoutMs }) {
  const CONNECT_MS = timeoutMs || CONNECT_DEFAULT;
  return new Promise((ok, no) => {
    const s = tls.connect({ socket: sock, servername: servername || (net.isIP(host) ? undefined : host), rejectUnauthorized: tlsVerify, ...(ca ? { ca } : {}), minVersion: 'TLSv1.2' });
    const t = setTimeout(() => { s.destroy(); no(Object.assign(new Error('timeout'), { timeout: true })); }, CONNECT_MS);
    s.once('secureConnect', () => { clearTimeout(t); s.removeAllListeners('error'); ok(s); });
    s.once('error', (e) => { clearTimeout(t); no(e); });
  });
}
const heloName = () => { const h = String(os.hostname() || '').toLowerCase().replace(/[^a-z0-9.-]/g, ''); return h.includes('.') ? h : (h || 'braxhn-tv') + '.local'; };
const caps = (r) => new Set(r.lines.slice(1).map(l => l.toUpperCase()));
const authMechs = (set) => new Set([...set].filter(l => l.startsWith('AUTH')).flatMap(l => l.split(/[\s=]+/).slice(1)));

/**
 * Skickar ett färdigt meddelande. o = { host, port, security, user?, pass?, accessToken?, tlsVerify?, ca?, helo?,
 * from (kuvertets avsändare), to: [adresser], raw (MIME, server/mail/mime.js), timeoutMs? (kortare tidsgränser, testerna) }. Returnerar { accepted, response }.
 * Kastar Error med e.mail = true och en svensk förklaring; e.permanent = mottagaren eller meddelandet nekades (inget nytt försök).
 */
export async function send(o) {
  const ctx = { host: o.host, port: o.port };
  if (!o.host || !(o.port > 0 && o.port < 65536)) throw err('Ange e-postserverns adress och port');
  if (!SECURITY.includes(o.security)) throw err('Välj kryptering: STARTTLS (587), TLS (465) eller ingen');
  let sock, rd;
  const write = (line) => { sock.write(line + '\r\n'); };
  const cmd = async (line, ms) => { write(line); return rd.next(ms); };
  try {
    sock = await connect(o);
    rd = new Reader(sock);
    let r = await rd.next(o.timeoutMs || REPLY_MS);
    if (r.code !== 220) throw replyError(r, 'greeting');
    const helo = o.helo || heloName();
    r = await cmd(`EHLO ${helo}`);
    if (r.code !== 250) throw replyError(r, 'ehlo');
    let set = caps(r), secure = o.security === 'tls';
    if (o.security === 'starttls') {
      if (!set.has('STARTTLS')) throw err('E-postservern erbjuder inte STARTTLS på den här porten – prova port 465 med TLS');
      r = await cmd('STARTTLS');
      if (r.code !== 220) throw replyError(r, 'starttls');
      rd.detach();
      sock = await upgrade(sock, o);
      rd = new Reader(sock);
      secure = true;
      r = await cmd(`EHLO ${helo}`);
      if (r.code !== 250) throw replyError(r, 'ehlo');
      set = caps(r);
    }
    if (o.user && (o.pass || o.accessToken)) {
      if (!secure) throw err('Inloggning kräver kryptering – välj STARTTLS eller TLS');
      const mechs = authMechs(set);
      if (o.accessToken) {
        if (!mechs.has('XOAUTH2')) throw err('E-postservern erbjuder inte inloggning med token (XOAUTH2)');
        const tok = Buffer.from(`user=${o.user}\x01auth=Bearer ${o.accessToken}\x01\x01`).toString('base64');
        r = await cmd(`AUTH XOAUTH2 ${tok}`);
        if (r.code === 334) r = await cmd(''); // felbeskrivning i base64 – avsluta utbytet
      } else if (mechs.has('PLAIN') || !mechs.has('LOGIN')) {
        r = await cmd(`AUTH PLAIN ${Buffer.from(`\0${o.user}\0${o.pass}`).toString('base64')}`);
      } else {
        r = await cmd('AUTH LOGIN');
        if (r.code === 334) r = await cmd(Buffer.from(o.user).toString('base64'));
        if (r.code === 334) r = await cmd(Buffer.from(o.pass).toString('base64'));
      }
      if (r.code !== 235) throw replyError(r, 'auth');
    }
    const to = [...new Set(o.to || [])];
    if (!to.length) throw err('Ingen mottagare');
    const size = set.has('SIZE') || [...set].some(l => l.startsWith('SIZE')) ? ` SIZE=${Buffer.byteLength(o.raw)}` : '';
    const utf8 = /[^\x00-\x7f]/.test(o.from + to.join('')) && set.has('SMTPUTF8') ? ' SMTPUTF8' : '';
    r = await cmd(`MAIL FROM:<${o.from}>${size}${utf8}`);
    if (r.code !== 250) throw replyError(r, 'from');
    const accepted = [];
    let last = null;
    for (const a of to) { r = await cmd(`RCPT TO:<${a}>`); if (r.code === 250 || r.code === 251) accepted.push(a); else last = r; }
    if (!accepted.length) throw replyError(last, 'rcpt');
    r = await cmd('DATA');
    if (r.code !== 354) throw replyError(r, 'data');
    sock.write(dotStuff(o.raw));
    r = await rd.next(DATA_MS);
    if (r.code !== 250) throw replyError(r, 'data');
    const response = r.lines.join(' ').slice(0, 200);
    try { write('QUIT'); await rd.next(5000); } catch {}
    return { accepted, response };
  } catch (e) { throw smtpError(e, ctx); }
  finally { try { sock?.destroy(); } catch {} }
}
