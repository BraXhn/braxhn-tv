// En låtsas-SMTP-server för testerna (node:net/node:tls): EHLO, STARTTLS, AUTH PLAIN/LOGIN/XOAUTH2, MAIL/RCPT/DATA
// med punkt-stuffing. Allt som tas emot sparas i server.mails ({ from, to, data (utan punkt-stuffing), raw, auth }).
// opts: { tls: { key, cert } (STARTTLS erbjuds, eller implicit TLS med implicit: true), user, pass, token, reject: { rcpt, auth } }
import net from 'node:net';
import tls from 'node:tls';

export function fakeSmtp(opts = {}) {
  const mails = [], sessions = [];
  const srv = net.createServer((raw) => {
    let sock = raw, buf = '', state = 'cmd', data = '', mail = null, secure = false, authed = null, loginStep = null, loginUser = '';
    const s = { commands: [] };
    sessions.push(s);
    const say = (l) => sock.write(l + '\r\n');
    const caps = () => ['250-fake.test hej', ...(opts.tls && !secure && !opts.implicit ? ['250-STARTTLS'] : []), '250-SIZE 10485760', '250-8BITMIME',
      ...(secure || opts.authPlain ? [`250-AUTH ${opts.mechs || 'PLAIN LOGIN XOAUTH2'}`] : []), '250 SMTPUTF8'];
    const onLine = (line) => {
      if (state === 'data') {
        if (line === '.') {
          mails.push({ ...mail, raw: data, data: data.replace(/(^|\r\n)\.\./g, '$1.'), auth: authed });
          state = 'cmd'; data = ''; mail = null; return say('250 2.0.0 OK köad');
        }
        data += (data ? '\r\n' : '') + line; return;
      }
      s.commands.push(line.replace(/^(AUTH \w+) .*/, '$1 …'));
      if (loginStep) {
        const v = Buffer.from(line, 'base64').toString();
        if (loginStep === 'user') { loginUser = v; loginStep = 'pass'; return say('334 UGFzc3dvcmQ6'); }
        loginStep = null;
        if (loginUser === opts.user && v === opts.pass) { authed = { mech: 'LOGIN', user: loginUser }; return say('235 2.7.0 OK'); }
        return say('535 5.7.8 Authentication credentials invalid');
      }
      const [cmd, ...rest] = line.split(' '), arg = rest.join(' ');
      switch (cmd.toUpperCase()) {
        case 'EHLO': s.helo = arg; return caps().forEach(say);
        case 'HELO': return say('250 fake.test');
        case 'STARTTLS': {
          if (!opts.tls) return say('502 nej');
          say('220 2.0.0 Ready to start TLS');
          raw.removeAllListeners('data');
          const t = new tls.TLSSocket(raw, { isServer: true, key: opts.tls.key, cert: opts.tls.cert });
          sock = t; secure = true; buf = '';
          t.on('data', onData); t.on('error', () => {});
          return;
        }
        case 'AUTH': {
          if (opts.reject?.auth) return say(opts.reject.auth);
          const [mech, b64] = arg.split(' ');
          if (mech === 'PLAIN') {
            const [, u, p] = Buffer.from(b64 || '', 'base64').toString().split('\0');
            if (u === opts.user && p === opts.pass) { authed = { mech, user: u }; return say('235 2.7.0 OK'); }
            return say('535 5.7.8 Authentication credentials invalid');
          }
          if (mech === 'LOGIN') { loginStep = 'user'; return say('334 VXNlcm5hbWU6'); }
          if (mech === 'XOAUTH2') {
            const v = Buffer.from(b64 || '', 'base64').toString();
            if (v === `user=${opts.user}\x01auth=Bearer ${opts.token}\x01\x01`) { authed = { mech, user: opts.user }; return say('235 2.7.0 OK'); }
            return say('334 eyJzdGF0dXMiOiI0MDEifQ==');
          }
          return say('504 okänd');
        }
        case 'MAIL': if ((opts.user && !authed)) return say('530 5.7.0 Authentication required'); mail = { from: /<([^>]*)>/.exec(arg)?.[1], to: [] }; return say('250 OK');
        case 'RCPT': { const a = /<([^>]*)>/.exec(arg)?.[1]; if (opts.reject?.rcpt === a) return say('550 5.1.1 Mottagaren finns inte'); mail.to.push(a); return say('250 OK'); }
        case 'DATA': state = 'data'; return say('354 Skicka');
        case 'QUIT': say('221 Hej då'); return sock.end();
        case '': return say('501 tomt'); // XOAUTH2-felets avslutande rad
        default: return say('502 okänt');
      }
    };
    function onData(d) {
      buf += d.toString('utf8');
      let i;
      while ((i = buf.indexOf('\r\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 2); onLine(l); }
    }
    const start = () => { sock.on('data', onData); sock.on('error', () => {}); say('220 fake.test ESMTP'); };
    if (opts.implicit) {
      const t = new tls.TLSSocket(raw, { isServer: true, key: opts.tls.key, cert: opts.tls.cert });
      sock = t; secure = true;
      t.on('secure', start); t.on('error', () => {});
    } else start();
  });
  srv.mails = mails; srv.sessions = sessions;
  return srv;
}
