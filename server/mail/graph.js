// Microsoft 365 via Microsoft Graph – modern inloggning (OAuth 2.0 client credentials) i stället för SMTP med
// lösenord, som Microsoft stänger av i Exchange Online. Inga SDK:er, bara fetch:
//
// - Token: POST https://login.microsoftonline.com/<tenant>/oauth2/v2.0/token med klient-id och klienthemlighet,
//   scope https://graph.microsoft.com/.default. Token sparas i minnet tills 5 min före utgång (aldrig på disk, aldrig i loggen).
// - Skicka: POST /users/<brevlåda>/sendMail med hela meddelandet som MIME i base64 (Content-Type: text/plain), så att
//   rubrikerna blir exakt de vi bygger i mime.js. Kräver applikationsbehörigheten Mail.Send.
// - Ta emot (svar på supportärenden, server/mailin.js): GET /users/<brevlåda>/mailFolders/inbox/messages, och PATCH för att
//   markera ett behandlat meddelande som läst med kategorin "BraXhn TV". Kräver Mail.ReadWrite.
// Behörigheterna begränsas till den enda brevlådan i Exchange (RBAC for Applications / Application Access Policy) – se docs/epost.md.
//
// GRAPH_URL/LOGIN_URL kan pekas om med EMAIL_GRAPH_URL/EMAIL_LOGIN_URL – bara för testerna (en låtsas-Graph på localhost).
const GRAPH = () => (process.env.EMAIL_GRAPH_URL || 'https://graph.microsoft.com').replace(/\/+$/, '') + '/v1.0';
const LOGIN = () => (process.env.EMAIL_LOGIN_URL || 'https://login.microsoftonline.com').replace(/\/+$/, '');
const TIMEOUT = 20000;
export const CATEGORY = 'BraXhn TV';

const err = (message, extra = {}) => Object.assign(new Error(message), { mail: true, ...extra });
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Katalog-id (GUID) eller domännamn som contoso.onmicrosoft.com */
export const validTenant = (t) => GUID.test(String(t || '')) || /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(String(t || ''));
export const validClientId = (t) => GUID.test(String(t || ''));

const tokens = new Map(); // tenant|klient → { token, until, secretHash }
export const _forgetTokens = () => tokens.clear();

/** Microsofts felkoder (AADSTS…) som svenska råd */
function loginError(status, j) {
  const d = String(j?.error_description || j?.error || '');
  if (/AADSTS7000215|invalid_client.*secret|AADSTS7000222/i.test(d)) return err(/7000222/.test(d) ? 'Klienthemligheten har gått ut – skapa en ny i Microsoft Entra (Certifikat och hemligheter) och klistra in den här' : 'Klienthemligheten stämmer inte – kopiera hemlighetens Värde (inte dess id) från Microsoft Entra');
  if (/AADSTS700016/i.test(d)) return err('Hittar inte appen – kontrollera klient-id (Program-id) och katalog-id (Klientorganisations-id)');
  if (/AADSTS90002|AADSTS900023|tenant/i.test(d)) return err('Hittar inte organisationen – kontrollera katalog-id (Klientorganisations-id)');
  return err(`Microsoft godtog inte inloggningen (${status}${j?.error ? ' ' + String(j.error).slice(0, 60) : ''}) – kontrollera katalog-id, klient-id och klienthemlighet`);
}
async function call(url, init, what) {
  let r;
  try { r = await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT) }); }
  catch (e) { throw err(`Kunde inte nå Microsoft (${what}) – kontrollera att servern når internet`, { retry: true, cause: e?.message }); }
  return r;
}

/** Åtkomsttoken (cachad). c = { tenant, clientId, secret } */
export async function token(c, { force = false } = {}) {
  if (!validTenant(c.tenant) || !validClientId(c.clientId) || !c.secret) throw err('Fyll i katalog-id, klient-id och klienthemlighet för Microsoft 365');
  const key = `${c.tenant}|${c.clientId}`;
  const hit = tokens.get(key);
  if (!force && hit && hit.until > Date.now() && hit.secret === c.secret) return hit.token;
  const body = new URLSearchParams({ client_id: c.clientId, client_secret: c.secret, scope: 'https://graph.microsoft.com/.default', grant_type: 'client_credentials' });
  const r = await call(`${LOGIN()}/${encodeURIComponent(c.tenant)}/oauth2/v2.0/token`, { method: 'POST', body, headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }, 'inloggning');
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) throw loginError(r.status, j);
  const life = Math.max(60, Math.min(24 * 3600, +j.expires_in || 3600));
  tokens.set(key, { token: j.access_token, until: Date.now() + (life - 300) * 1000, secret: c.secret });
  return j.access_token;
}

/** Fel från Graph (efter inloggningen) som svenska råd */
async function graphError(r, what) {
  const j = await r.json().catch(() => ({}));
  const code = String(j?.error?.code || ''), m = String(j?.error?.message || '');
  if (r.status === 401) return err(`Microsoft godtog inte appens token (${what}) – kontrollera att appen har applikationsbehörigheten och att en administratör har godkänt den`, { retry: true });
  if (r.status === 403 || code === 'ErrorAccessDenied') return err(what === 'skicka'
    ? 'Appen får inte skicka från brevlådan – ge applikationsbehörigheten Mail.Send, godkänn den som administratör och kontrollera att brevlådan ingår i begränsningen (RBAC/Application Access Policy)'
    : 'Appen får inte läsa brevlådan – ge applikationsbehörigheten Mail.ReadWrite och godkänn den som administratör, eller stäng av mottagning av svar');
  if (r.status === 404 || code === 'ErrorInvalidUser' || code === 'MailboxNotEnabledForRESTAPI' || code === 'ResourceNotFound') return err('Hittar inte brevlådan – kontrollera adressen (den ska vara en riktig brevlåda i Microsoft 365, t.ex. support@dindomän.se)');
  if (r.status === 429 || r.status >= 500) return err(`Microsoft är upptaget just nu (${r.status}) – försöker igen senare`, { retry: true, wait: +r.headers.get('retry-after') || 0 });
  return err(`Microsoft svarade ${r.status} (${what})${code ? ': ' + code.slice(0, 80) : ''}${m ? ' – ' + m.slice(0, 120) : ''}`, { permanent: r.status === 400 });
}
const mbx = (c) => `${GRAPH()}/users/${encodeURIComponent(c.mailbox)}`;
async function authed(c, url, init, what) {
  let t = await token(c);
  let r = await call(url, { ...init, headers: { ...(init.headers || {}), Authorization: `Bearer ${t}` } }, what);
  if (r.status === 401) { // token återkallad eller ändrade behörigheter: en ny token en gång
    t = await token(c, { force: true });
    r = await call(url, { ...init, headers: { ...(init.headers || {}), Authorization: `Bearer ${t}` } }, what);
  }
  return r;
}

/** Skickar ett färdigt MIME-meddelande (mime.build().raw) från brevlådan. c = { tenant, clientId, secret, mailbox } */
export async function send(c, raw) {
  if (Buffer.byteLength(raw) > 3.5 * 1024 * 1024) throw err('Meddelandet är för stort för Microsoft 365 (högst 4 MB)', { permanent: true });
  const r = await authed(c, `${mbx(c)}/sendMail`, { method: 'POST', body: Buffer.from(raw).toString('base64'), headers: { 'Content-Type': 'text/plain' } }, 'skicka');
  if (r.status !== 202 && !r.ok) throw await graphError(r, 'skicka');
  return { accepted: true };
}

/**
 * Nya meddelanden i inkorgen från och med since (ISO-tid), äldst först, högst top. Varje meddelande:
 * { id, subject, from, to: [adresser], cc, received, text, headers: [{ name, value }], categories, isRead }.
 */
export async function inbox(c, since, top = 25) {
  const q = new URLSearchParams({
    $filter: `receivedDateTime ge ${since}`, $orderby: 'receivedDateTime asc', $top: String(top),
    $select: 'id,subject,from,toRecipients,ccRecipients,receivedDateTime,body,internetMessageHeaders,categories,isRead,internetMessageId'
  });
  const r = await authed(c, `${mbx(c)}/mailFolders/inbox/messages?${q}`, { headers: { Prefer: 'outlook.body-content-type="text"' } }, 'läsa');
  if (!r.ok) throw await graphError(r, 'läsa');
  const j = await r.json().catch(() => ({}));
  const addr = (x) => String(x?.emailAddress?.address || '').toLowerCase();
  return (Array.isArray(j.value) ? j.value : []).map(m => ({
    id: String(m.id || ''), subject: String(m.subject || ''), from: addr(m.from), to: (m.toRecipients || []).map(addr), cc: (m.ccRecipients || []).map(addr),
    received: String(m.receivedDateTime || ''), text: String(m.body?.content || ''), html: m.body?.contentType === 'html',
    headers: Array.isArray(m.internetMessageHeaders) ? m.internetMessageHeaders : [], categories: m.categories || [], isRead: !!m.isRead,
    messageId: String(m.internetMessageId || '')
  }));
}
/** Markerar ett meddelande som behandlat: läst och kategorin "BraXhn TV" (det syns i Outlook) */
export async function markDone(c, id, categories = []) {
  const r = await authed(c, `${mbx(c)}/messages/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify({ isRead: true, categories: [...new Set([...categories, CATEGORY])] }), headers: { 'Content-Type': 'application/json' } }, 'markera');
  if (!r.ok) throw await graphError(r, 'markera');
}
/** Provar läsbehörigheten (Administration → Skicka testmejl när mottagning är på) */
export async function canRead(c) {
  const r = await authed(c, `${mbx(c)}/mailFolders/inbox/messages?$top=1&$select=id`, {}, 'läsa');
  if (!r.ok) throw await graphError(r, 'läsa');
  return true;
}
