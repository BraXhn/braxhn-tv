// Push-notiser till iPhone och iPad via Apple Push Notification service (APNs), för BraXhn Relay (server.js).
//
// Bara reläets operatör har APNs-nyckeln (.p8 från Apples utvecklarkonto som äger appen net.braxhn.tv). Hemservrarna
// ber reläet skicka (POST /_relay/push i server.js) och ser aldrig nyckeln.
//
// - Inloggningen mot APNs är en JWT signerad med ES256 (nyckeln är en P-256-nyckel), med kid = nyckelns id, iss = team-id
//   och iat. Apple godtar en token i högst en timme och vill inte ha en ny oftare än var 20:e minut: den förnyas var
//   50:e minut, och direkt om APNs svarar ExpiredProviderToken.
// - Varje notis är en egen HTTP/2-förfrågan (node:http2) till api.push.apple.com (production) eller
//   api.sandbox.push.apple.com (sandbox: appar byggda och installerade från Xcode). En anslutning per miljö hålls öppen
//   och öppnas igen när den stängs.
// - Svaret 410 (Unregistered) och 400 BadDeviceToken / DeviceTokenNotForTopic betyder att enhetens token inte gäller
//   längre: hemservern får dem tillbaka och glömmer dem.
// Inga npm-beroenden – bara Nodes inbyggda moduler.
import http2 from 'node:http2';
import crypto from 'node:crypto';
import fs from 'node:fs';

export const HOSTS = { production: 'https://api.push.apple.com', sandbox: 'https://api.sandbox.push.apple.com' };
export const JWT_TTL = 50 * 60e3;          // förnyas var 50:e minut (Apple: högst 60, inte oftare än var 20:e)
export const MAX_PAYLOAD = 4096;           // byte, Apples gräns för en vanlig notis
const REQUEST_TIMEOUT = 15e3;
/** Svar som betyder att token aldrig kommer att fungera igen (hemservern glömmer den) */
export const INVALID_REASONS = new Set(['BadDeviceToken', 'Unregistered', 'DeviceTokenNotForTopic', 'ExpiredToken']);
export const TOKEN_RE = /^[0-9a-f]{64,200}$/i;

const b64u = (b) => Buffer.from(b).toString('base64url');

/** JWT för APNs: ES256 med kid (nyckelns id), iss (team-id) och iat. key = KeyObject eller PEM. */
export function apnsJwt({ key, keyId, teamId, now = Date.now() }) {
  const head = b64u(JSON.stringify({ alg: 'ES256', kid: keyId }));
  const body = b64u(JSON.stringify({ iss: teamId, iat: Math.floor(now / 1000) }));
  // ieee-p1363 = r||s (64 byte), som JWS kräver – inte DER
  const sig = crypto.sign('sha256', Buffer.from(`${head}.${body}`), { key, dsaEncoding: 'ieee-p1363' });
  return `${head}.${body}.${b64u(sig)}`;
}

/** Läser .p8-nyckeln (PEM). Felmeddelandet innehåller aldrig nyckeln. */
export function parseKey(pem) {
  let key = null;
  // I en miljövariabel skrivs radbrytningarna ofta som \n
  try { key = crypto.createPrivateKey(String(pem || '').replace(/\\n/g, '\n').trim()); } catch {}
  if (!key || key.asymmetricKeyType !== 'ec' || key.asymmetricKeyDetails?.namedCurve !== 'prime256v1')
    throw new Error('APNs-nyckeln går inte att läsa. Använd hela AuthKey_<id>.p8 från Apple, med raderna BEGIN PRIVATE KEY och END PRIVATE KEY.');
  return key;
}

/** Kort beteckning för en token i loggar och fel: aldrig själva token */
export const tokenTag = (t) => crypto.createHash('sha256').update(String(t)).digest('hex').slice(0, 8);

/**
 * Konfigurationen ur miljön: APNS_KEY_FILE eller APNS_KEY, APNS_KEY_ID, APNS_TEAM_ID och APNS_TOPIC (net.braxhn.tv).
 * Returnerar { config } när push går att använda, { off: 'skäl' } annars (reläet fungerar då som förut utan push).
 * APNS_URL_PRODUCTION / APNS_URL_SANDBOX ersätter Apples adresser – bara för testerna (en låtsad APNs).
 */
export function configFromEnv(env = process.env) {
  const file = env.APNS_KEY_FILE, raw = env.APNS_KEY;
  if (!file && !raw) return { off: 'ingen APNs-nyckel (APNS_KEY_FILE eller APNS_KEY)' };
  const keyId = String(env.APNS_KEY_ID || '').trim(), teamId = String(env.APNS_TEAM_ID || '').trim();
  if (!/^[A-Z0-9]{10}$/.test(keyId)) return { off: 'APNS_KEY_ID saknas eller är fel (10 tecken, t.ex. ABC123DEFG)' };
  if (!/^[A-Z0-9]{10}$/.test(teamId)) return { off: 'APNS_TEAM_ID saknas eller är fel (10 tecken)' };
  let pem;
  if (file) { try { pem = fs.readFileSync(file, 'utf8'); } catch (e) { return { off: `APNs-nyckeln ${file} går inte att läsa (${e.code || e.message})` }; } }
  else pem = raw;
  let key;
  try { key = parseKey(pem); } catch (e) { return { off: e.message }; }
  const topic = String(env.APNS_TOPIC || 'net.braxhn.tv').trim();
  const hosts = { production: env.APNS_URL_PRODUCTION || HOSTS.production, sandbox: env.APNS_URL_SANDBOX || HOSTS.sandbox };
  return { config: { key, keyId, teamId, topic, hosts } };
}

/** APNs-kroppen: aps.alert med rubrik och text, ljud, tråd – och hemserverns data bredvid (aldrig över aps) */
export function payloadOf({ alert, data, threadId }) {
  const aps = { alert: { title: String(alert.title), body: String(alert.body) }, sound: 'default' };
  if (threadId) aps['thread-id'] = String(threadId);
  const out = {};
  if (data && typeof data === 'object' && !Array.isArray(data)) for (const [k, v] of Object.entries(data)) if (k !== 'aps') out[k] = v;
  out.aps = aps;
  return JSON.stringify(out);
}

/**
 * Klienten mot APNs. send({ token, env, topic, payload, collapseId }) → { ok, status, reason, invalid }.
 * Kastar aldrig för fel från APNs eller nätet – de blir { ok: false, reason }.
 */
export function createApns({ key, keyId, teamId, topic, hosts = HOSTS, now = () => Date.now(), log = () => {} }) {
  const sessions = new Map();
  let jwt = null, jwtAt = 0;
  const token = (force = false) => {
    if (force || !jwt || now() - jwtAt >= JWT_TTL) { jwt = apnsJwt({ key, keyId, teamId, now: now() }); jwtAt = now(); }
    return jwt;
  };
  function session(env) {
    const s = sessions.get(env);
    if (s && !s.destroyed && !s.closed) return s;
    const origin = hosts[env];
    const n = http2.connect(origin, { maxSessionMemory: 16 });
    n.on('error', (e) => log(`APNs (${env}): ${e.code || e.message}`));
    n.on('goaway', () => n.close());
    n.on('close', () => { if (sessions.get(env) === n) sessions.delete(env); });
    // Hålls inte vid liv i onödan: en tom anslutning stängs efter 10 minuter (öppnas igen vid nästa notis)
    n.setTimeout(10 * 60e3, () => n.close());
    n.unref?.();
    sessions.set(env, n);
    return n;
  }
  function once({ token: dev, env, topic: tp, payload, collapseId, auth }) {
    return new Promise((resolve) => {
      let st;
      const headers = {
        ':method': 'POST', ':path': `/3/device/${dev}`, authorization: `bearer ${auth}`,
        'apns-topic': tp || topic, 'apns-push-type': 'alert', 'apns-priority': '10',
        // En notis som inte når fram inom ett dygn (telefonen avstängd) behövs inte längre
        'apns-expiration': String(Math.floor(now() / 1000) + 86400),
        'content-type': 'application/json', 'content-length': Buffer.byteLength(payload)
      };
      if (collapseId) headers['apns-collapse-id'] = collapseId;
      try { st = session(env).request(headers); } catch (e) { return resolve({ status: 0, reason: e.code || e.message }); }
      let status = 0, body = '';
      const t = setTimeout(() => { st.close(http2.constants.NGHTTP2_CANCEL); resolve({ status: 0, reason: 'timeout' }); }, REQUEST_TIMEOUT);
      st.setEncoding('utf8');
      st.on('response', (h) => { status = h[':status']; });
      st.on('data', (d) => { if (body.length < 4096) body += d; });
      st.on('end', () => { clearTimeout(t); let reason = ''; try { reason = JSON.parse(body).reason || ''; } catch {} resolve({ status, reason }); });
      st.on('error', (e) => { clearTimeout(t); resolve({ status: 0, reason: e.code || e.message }); });
      st.end(payload);
    });
  }
  async function send(msg) {
    if (!hosts[msg.env]) return { ok: false, status: 0, reason: 'okänd miljö', invalid: false };
    let r = await once({ ...msg, auth: token() });
    // Token för gammal (klockan på reläet, eller en token som Apple slutat godta): en ny och ett försök till
    if (r.status === 403 && r.reason === 'ExpiredProviderToken') r = await once({ ...msg, auth: token(true) });
    const invalid = r.status === 410 || (r.status === 400 && INVALID_REASONS.has(r.reason));
    return { ok: r.status === 200, status: r.status, reason: r.reason, invalid };
  }
  function close() { for (const s of sessions.values()) s.close(); sessions.clear(); }
  return { send, close, topic, jwt: () => token() };
}
