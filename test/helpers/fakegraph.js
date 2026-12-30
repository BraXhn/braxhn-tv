// En låtsas-Microsoft Graph för testerna (lokal HTTP-server): inloggningen (client credentials), sendMail med MIME,
// inkorgen och PATCH av meddelanden. Servern pekas hit med EMAIL_GRAPH_URL/EMAIL_LOGIN_URL (bara i testerna).
// g.sent = skickade meddelanden ({ raw, from }), g.tokens = antal utfärdade token, g.inbox = meddelanden i inkorgen
// (lägg till med g.deliver), g.patched = PATCH-anrop, g.failSend = { status, body } nästa sändning (en gång eller always).
import http from 'node:http';

export function fakeGraph({ tenant = 'contoso.onmicrosoft.com', clientId, secret, mailbox }) {
  const g = { sent: [], tokens: 0, inbox: [], patched: [], failSend: null, requests: [], live: new Set() };
  let n = 0;
  const json = (res, code, o, h = {}) => { res.writeHead(code, { 'Content-Type': 'application/json', ...h }); res.end(JSON.stringify(o)); };
  const authOk = (req) => g.live.has(String(req.headers.authorization || '').replace(/^Bearer /, ''));
  g.server = http.createServer((req, res) => {
    let body = '';
    req.on('data', d => body += d);
    req.on('end', () => {
      const u = new URL(req.url, 'http://x');
      g.requests.push({ method: req.method, path: u.pathname, auth: req.headers.authorization || '' });
      if (req.method === 'POST' && u.pathname === `/${tenant}/oauth2/v2.0/token`) {
        const p = new URLSearchParams(body);
        if (p.get('grant_type') !== 'client_credentials' || p.get('scope') !== 'https://graph.microsoft.com/.default') return json(res, 400, { error: 'invalid_request' });
        if (p.get('client_id') !== clientId) return json(res, 400, { error: 'unauthorized_client', error_description: 'AADSTS700016: Application not found' });
        if (p.get('client_secret') !== secret) return json(res, 401, { error: 'invalid_client', error_description: 'AADSTS7000215: Invalid client secret provided.' });
        const t = `tok-${++g.tokens}`; g.live.add(t);
        return json(res, 200, { token_type: 'Bearer', expires_in: 3599, access_token: t });
      }
      if (u.pathname.startsWith('/' ) && /oauth2/.test(u.pathname)) return json(res, 400, { error: 'invalid_request', error_description: 'AADSTS90002: Tenant not found' });
      if (!authOk(req)) return json(res, 401, { error: { code: 'InvalidAuthenticationToken', message: 'Access token is empty.' } });
      const box = `/v1.0/users/${encodeURIComponent(mailbox)}`;
      if (req.method === 'POST' && u.pathname === `${box}/sendMail`) {
        if (g.failSend) { const f = g.failSend; if (!f.always) g.failSend = null; return json(res, f.status, f.body || { error: { code: 'ErrorX', message: 'fel' } }, f.headers || {}); }
        if (req.headers['content-type'] !== 'text/plain') return json(res, 400, { error: { code: 'ErrorMimeContentInvalidBase64String' } });
        g.sent.push({ raw: Buffer.from(body, 'base64').toString('utf8') });
        res.writeHead(202); return res.end();
      }
      if (req.method === 'GET' && u.pathname === `${box}/mailFolders/inbox/messages`) {
        if (g.failRead) return json(res, 403, { error: { code: 'ErrorAccessDenied', message: 'Access is denied.' } });
        const since = /receivedDateTime ge (\S+)/.exec(u.searchParams.get('$filter') || '')?.[1] || '';
        const top = +u.searchParams.get('$top') || 10;
        const list = g.inbox.filter(m => m.receivedDateTime >= since).sort((a, b) => a.receivedDateTime.localeCompare(b.receivedDateTime)).slice(0, top);
        return json(res, 200, { value: list });
      }
      const pm = new RegExp(`^${box.replace(/[.+]/g, '\\$&')}/messages/([^/]+)$`).exec(u.pathname);
      if (req.method === 'PATCH' && pm) {
        const m = g.inbox.find(x => x.id === decodeURIComponent(pm[1]));
        if (!m) return json(res, 404, { error: { code: 'ErrorItemNotFound' } });
        const b = JSON.parse(body || '{}');
        Object.assign(m, b); g.patched.push({ id: m.id, ...b });
        return json(res, 200, m);
      }
      if (u.pathname.startsWith('/v1.0/users/')) return json(res, 404, { error: { code: 'ErrorInvalidUser', message: 'The requested user is invalid.' } });
      json(res, 404, { error: { code: 'NotFound' } });
    });
  });
  /** Lägger ett meddelande i inkorgen */
  g.deliver = ({ from, to, cc = [], subject = 'Re: svar', text, headers = [], at = new Date() }) => {
    const m = { id: `m${++n}`, subject, from: { emailAddress: { address: from } }, toRecipients: [].concat(to).map(a => ({ emailAddress: { address: a } })),
      ccRecipients: cc.map(a => ({ emailAddress: { address: a } })), receivedDateTime: at.toISOString().replace(/\.\d+Z$/, 'Z'), body: { contentType: 'text', content: text },
      internetMessageHeaders: headers, categories: [], isRead: false };
    g.inbox.push(m);
    return m;
  };
  return g;
}

/** Textdelen ur ett MIME-meddelande (quoted-printable avkodad) */
export function textOf(raw) {
  const m = /Content-Type: text\/plain; charset=utf-8\r\nContent-Transfer-Encoding: quoted-printable\r\n\r\n([\s\S]*?)(?:\r\n--=_bx|$)/.exec(raw);
  if (!m) return '';
  return Buffer.from(m[1].replace(/=\r\n/g, '').replace(/=([0-9A-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))), 'latin1').toString('utf8');
}
/** En rubrik ur ett MIME-meddelande (encoded words avkodade) */
export function headerOf(raw, name) {
  const head = raw.split('\r\n\r\n')[0].replace(/\r\n[ \t]+/g, ' ');
  const m = new RegExp(`^${name}: (.*)$`, 'mi').exec(head);
  if (!m) return null;
  return m[1].replace(/=\?UTF-8\?B\?([^?]*)\?=\s*/gi, (_, b) => Buffer.from(b, 'base64').toString('utf8'));
}
