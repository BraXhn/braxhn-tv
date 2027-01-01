// E-post (valfritt tillägg, avstängt som standard): utskick av lösenordsåterställning, bekräftelse av e-postadress,
// inbjudningar, supportärenden, uppfyllda önskemål, nya filmer och serier och viktiga kontohändelser. Utan e-post
// fungerar allt precis som förut – varje anrop hit gör ingenting när leverantören är "Av".
//
// Leverantörer (Administration → E-post): Microsoft 365 via Microsoft Graph med modern inloggning (server/mail/graph.js)
// eller SMTP till vilken tjänst som helst (server/mail/smtp.js). Meddelandet byggs alltid av server/mail/mime.js.
//
// Kön (tabellen email_queue): allt som skickas läggs först i kön och skickas av en egen slinga med nya försök
// (1 min, 5 min, 15 min, 1 h, 3 h, 6 h …, högst MAX_TRIES). Ett e-postfel stoppar därför aldrig något annat:
// lösenordsåterställningen, supporten och skanningen väntar inte på leverantören. Fel som inte blir bättre av ett nytt
// försök (mottagaren finns inte, meddelandet nekades) tas bort direkt. Status (senast skickat, senaste fel) visas i
// Administration. Mottagaradresser skrivs bara maskerade i loggen.
//
// Hemligheter: klienthemligheten (Graph) och SMTP-lösenordet sparas krypterade (AES-256-GCM med /config/email.key),
// skickas aldrig till webbläsaren (bara att de finns) och skrivs aldrig i loggen eller i fel.
//
// Mottagarna: bara bekräftade adresser (users.email med email_verified = 1). Profiler utan eget konto (users.parent_id)
// har ingen egen adress – det som gäller dem går till huvudkontots adress. Varje användare väljer själv vad hen vill
// ha (users.email_prefs) och administratören vad servern skickar alls (email_kinds). Allt utom återställning,
// bekräftelse och inbjudan har en länk för att sluta få mejlen och rubrikerna List-Unsubscribe/List-Unsubscribe-Post.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { get, all, run, now, tx, getSetting, setSetting, CONFIG, IMAGES } from './db.js';
import * as mime from './mail/mime.js';
import * as smtp from './mail/smtp.js';
import * as graph from './mail/graph.js';
import { render, logoImage } from './mail/templates.js';
import { tr } from './i18n.js';
import { sized } from './imgsize.js';
import { isPrivate } from './util.js';

export const PROVIDERS = ['off', 'graph', 'smtp'];
/** Vad servern kan skicka (administratören slår av och på). verify (bekräfta adressen) går alltid när e-post är på. */
export const KINDS = {
  reset: 'Glömt lösenordet (länk för att välja ett nytt)', invite: 'Inbjudningar per e-post', support: 'Supportärenden (svar och ny status)',
  requests: 'Uppfyllda önskemål', digest: 'Nya filmer och serier (sammanfattning)', account: 'Viktiga kontohändelser (nytt lösenord, inloggning utanför hemmet)'
};
export const DEFAULT_KINDS = 'reset,invite,support,requests,digest,account';
/** Det användaren själv väljer under Mitt konto → E-post (reset och verify går alltid till den egna adressen) */
export const DEFAULT_PREFS = { support: true, requests: true, account: true, digest: 'off' };
export const DIGEST = ['off', 'daily', 'weekly'];
const UNSUB_KINDS = ['support', 'requests', 'account', 'digest'];
export const MAX_TRIES = 8;
const BACKOFF = [60, 300, 900, 3600, 3 * 3600, 6 * 3600, 6 * 3600, 12 * 3600];
const MAX_QUEUE = 2000;
export const RESET_TTL = 30 * 60, VERIFY_TTL = 24 * 3600;

const err = (status, message) => Object.assign(new Error(message), { status });

// ---------- hemligheter ----------
const KEY_FILE = path.join(CONFIG, 'email.key');
let key = null;
function serverKey() {
  if (key) return key;
  try { const k = fs.readFileSync(KEY_FILE); if (k.length === 32) return (key = k); } catch {}
  const k = crypto.randomBytes(32);
  try { fs.writeFileSync(KEY_FILE, k, { mode: 0o600, flag: 'wx' }); key = k; }
  catch { const r = fs.readFileSync(KEY_FILE); if (r.length !== 32) throw new Error('email.key är trasig'); key = r; }
  return key;
}
function seal(name, text) {
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', serverKey(), iv);
  c.setAAD(Buffer.from(`email:${name}`));
  const ct = Buffer.concat([c.update(String(text), 'utf8'), c.final()]);
  return 'v1:' + Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64');
}
function unseal(name, enc) {
  if (!enc) return '';
  try {
    const b = Buffer.from(String(enc).slice(3), 'base64');
    const d = crypto.createDecipheriv('aes-256-gcm', serverKey(), b.subarray(0, 12));
    d.setAAD(Buffer.from(`email:${name}`));
    d.setAuthTag(b.subarray(12, 28));
    return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
  } catch { return ''; }
}
const mac = (s, n = 20) => crypto.createHmac('sha256', serverKey()).update(s).digest('hex').slice(0, n);
const macOk = (a, b) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && crypto.timingSafeEqual(x, y); };
export const sha = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');

// ---------- inställningar ----------
const S = (k, d = '') => getSetting('email_' + k, d);
export function cfg() {
  const provider = PROVIDERS.includes(S('provider')) ? S('provider') : 'off';
  const from = S('from');
  return {
    provider, from, fromName: S('from_name', 'BraXhn TV') || 'BraXhn TV',
    graph: { tenant: S('graph_tenant'), clientId: S('graph_client'), secret: unseal('graph_secret', S('graph_secret')), mailbox: S('graph_mailbox') || from },
    smtp: { host: S('smtp_host'), port: +S('smtp_port', '587') || 587, security: smtp.SECURITY.includes(S('smtp_security')) ? S('smtp_security') : 'starttls',
      user: S('smtp_user'), pass: unseal('smtp_pass', S('smtp_pass')), tlsVerify: S('smtp_verify', '1') !== '0' },
    receive: provider === 'graph' && S('receive', '1') !== '0',
    kinds: new Set(S('kinds', DEFAULT_KINDS).split(',').filter(k => KINDS[k]))
  };
}
/** Vad som saknas för att kunna skicka (svensk text), eller null */
export function missing(c = cfg()) {
  if (c.provider === 'off') return 'E-post är avstängt';
  if (!mime.validAddress(c.from)) return 'Ange avsändaradressen';
  if (c.provider === 'graph') {
    if (!graph.validTenant(c.graph.tenant)) return 'Ange katalog-id (Klientorganisations-id) från Microsoft Entra';
    if (!graph.validClientId(c.graph.clientId)) return 'Ange klient-id (Program-id) från Microsoft Entra';
    if (!c.graph.secret) return 'Ange klienthemligheten från Microsoft Entra';
    if (!mime.validAddress(c.graph.mailbox)) return 'Ange brevlådan som mejlen skickas från';
  } else {
    if (!c.smtp.host) return 'Ange e-postserverns adress';
  }
  return null;
}
/** Kan servern skicka e-post? */
export const configured = () => !missing();
/** Skickar servern den här sortens mejl? (kind = nyckel i KINDS) */
export const kindOn = (kind) => { const c = cfg(); return !missing(c) && c.kinds.has(kind); };
export const receiving = () => { const c = cfg(); return !missing(c) && c.receive; };

/** Inställningarna som administratören ser dem – hemligheterna bara som "finns" */
export function adminView() {
  const c = cfg();
  return {
    provider: c.provider, providers: PROVIDERS, from: c.from, fromName: c.fromName,
    graph: { tenant: c.graph.tenant, clientId: c.graph.clientId, mailbox: S('graph_mailbox'), secretSet: !!S('graph_secret'), secretOk: !S('graph_secret') || !!c.graph.secret },
    smtp: { host: c.smtp.host, port: c.smtp.port, security: c.smtp.security, user: c.smtp.user, passSet: !!S('smtp_pass'), passOk: !S('smtp_pass') || !!c.smtp.pass, tlsVerify: c.smtp.tlsVerify },
    receive: S('receive', '1') !== '0', receiveSupported: c.provider === 'graph',
    kinds: [...c.kinds], allKinds: KINDS, missing: c.provider === 'off' ? null : missing(c),
    publicUrl: publicBase() || null, status: status(), queued: get('SELECT COUNT(*) AS n FROM email_queue').n
  };
}
const str = (v, max = 300) => typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max) : undefined;
/** Sparar administratörens ändringar. Tomma hemligheter behåller den sparade; clearSecret tar bort den. */
export function save(b = {}) {
  if (b.provider !== undefined && !PROVIDERS.includes(b.provider)) throw err(400, 'Okänd leverantör');
  const from = str(b.from, 254);
  if (from !== undefined && from && !mime.validAddress(from)) throw err(400, 'Avsändaradressen ser inte ut som en e-postadress');
  const mailbox = str(b.graph?.mailbox, 254);
  if (mailbox && !mime.validAddress(mailbox)) throw err(400, 'Brevlådan ser inte ut som en e-postadress');
  const tenant = str(b.graph?.tenant, 100), client = str(b.graph?.clientId, 100);
  if (tenant && !graph.validTenant(tenant)) throw err(400, 'Katalog-id ska vara ett id som 12345678-aaaa-bbbb-cccc-1234567890ab eller ett domännamn');
  if (client && !graph.validClientId(client)) throw err(400, 'Klient-id ska vara ett id som 12345678-aaaa-bbbb-cccc-1234567890ab');
  const host = str(b.smtp?.host, 253);
  if (host && !/^[a-z0-9.-]+$|^\[?[0-9a-f:.]+\]?$/i.test(host)) throw err(400, 'E-postserverns adress ska vara ett namn som smtp.example.com');
  const port = b.smtp?.port !== undefined ? parseInt(b.smtp.port, 10) : undefined;
  if (port !== undefined && !(port > 0 && port < 65536)) throw err(400, 'Porten ska vara ett tal, vanligen 587 eller 465');
  if (b.smtp?.security !== undefined && !smtp.SECURITY.includes(b.smtp.security)) throw err(400, 'Okänt krypteringsläge');
  const set = (k, v) => { if (v !== undefined) setSetting('email_' + k, v); };
  set('provider', b.provider); set('from', from); set('from_name', str(b.fromName, 80));
  set('graph_tenant', tenant); set('graph_client', client); set('graph_mailbox', mailbox);
  const gs = typeof b.graph?.secret === 'string' ? b.graph.secret.trim() : '';
  if (gs) { if (gs.length > 500) throw err(400, 'Klienthemligheten är för lång'); setSetting('email_graph_secret', seal('graph_secret', gs)); graph._forgetTokens(); }
  if (b.graph?.clearSecret) setSetting('email_graph_secret', '');
  set('smtp_host', host); set('smtp_port', port); set('smtp_security', b.smtp?.security); set('smtp_user', str(b.smtp?.user, 254));
  const sp = typeof b.smtp?.pass === 'string' ? b.smtp.pass : '';
  if (sp) { if (sp.length > 500) throw err(400, 'Lösenordet är för långt'); setSetting('email_smtp_pass', seal('smtp_pass', sp)); }
  if (b.smtp?.clearPass) setSetting('email_smtp_pass', '');
  if (b.smtp?.tlsVerify !== undefined) setSetting('email_smtp_verify', b.smtp.tlsVerify ? '1' : '0');
  if (b.receive !== undefined) setSetting('email_receive', b.receive ? '1' : '0');
  if (Array.isArray(b.kinds)) setSetting('email_kinds', b.kinds.filter(k => KINDS[k]).join(','));
  kick();
  return adminView();
}

/** Serverns adress utifrån för länkar i mejl: publik adress, annars reläets, annars hemadressen. Aldrig förfrågans Host. */
export function publicBase() {
  const pick = (u) => { u = String(u || '').trim().replace(/\/+$/, ''); return /^https?:\/\/[^\s/]+$/i.test(u) ? u : ''; };
  const relay = getSetting('relay_url', '') && getSetting('relay_secret', '') ? (getSetting('relay_public_url', '') || getSetting('relay_url', '')) : '';
  return pick(getSetting('public_url', process.env.PUBLIC_URL || '')) || pick(relay) || pick(String(getSetting('local_url', process.env.LOCAL_URL || '')).split(',')[0]);
}

// ---------- status ----------
export function status() {
  try { const s = JSON.parse(S('status', '{}')); return s && typeof s === 'object' ? s : {}; } catch { return {}; }
}
const setStatus = (o) => setSetting('email_status', JSON.stringify({ ...status(), ...o }));
/** a***@domän.se – loggen visar aldrig hela adresser */
export const maskAddr = (a) => { const [l, d] = String(a).split('@'); return d ? `${l.slice(0, 1)}***@${d}` : '***'; };

// ---------- leverans ----------
/** Skickar ett färdigt meddelande med den valda leverantören (utan kö) */
async function deliver(c, built, to) {
  if (c.provider === 'graph') return graph.send(c.graph, built.raw);
  return smtp.send({ ...c.smtp, from: c.from, to: [to], raw: built.raw });
}
let busy = null, timer = null;
/** Mejl i kön som ska skickas nu, ett i taget. Returnerar när kön är genomgången. */
export function flush() {
  if (busy) return busy;
  busy = (async () => {
    await null; // busy måste vara satt innan något körs (annars blir en tom kö ett löfte som aldrig släpps)
    try {
      for (let guard = 0; guard < 500; guard++) {
        const c = cfg();
        if (missing(c)) return;
        const r = get('SELECT * FROM email_queue WHERE next_try <= ? ORDER BY next_try, id LIMIT 1', now());
        if (!r) return;
        try {
          await deliver(c, { raw: r.secret }, r.to_addr);
          run('DELETE FROM email_queue WHERE id=?', r.id);
          const st = status();
          setStatus({ lastOk: now(), sent: (st.sent || 0) + 1, lastKind: r.kind });
        } catch (e) {
          const tries = r.tries + 1, permanent = !!e.permanent || tries >= MAX_TRIES;
          const msg = String(e.message || e).slice(0, 300);
          if (permanent) run('DELETE FROM email_queue WHERE id=?', r.id);
          else run('UPDATE email_queue SET tries=?, next_try=?, error=? WHERE id=?', tries, now() + Math.max(BACKOFF[Math.min(tries - 1, BACKOFF.length - 1)], +e.wait || 0), msg, r.id);
          const st = status();
          setStatus({ lastError: msg, lastErrorAt: now(), failed: (st.failed || 0) + (permanent ? 1 : 0) });
          console.warn(`[e-post] ${permanent ? 'gav upp' : 'nytt försök senare'} (${r.kind} till ${maskAddr(r.to_addr)}): ${msg}`);
          if (e.retry && !permanent) return; // leverantören nås inte: resten av kön väntar till nästa varv
        }
      }
    } finally { busy = null; }
  })();
  return busy;
}
/** Kör kön strax (efter något nytt i kön eller nya inställningar) */
export function kick() {
  if (timer) return;
  timer = setTimeout(() => { timer = null; flush().catch(e => console.warn('[e-post]', e.message)); }, 50);
  timer.unref?.();
}
setInterval(() => { if (get('SELECT 1 AS x FROM email_queue WHERE next_try <= ? LIMIT 1', now())) kick(); }, 30e3).unref();

/** Lägger ett färdigt meddelande i kön. Returnerar köns id (null när e-post är av eller adressen saknas). */
export function enqueue(kind, userId, to, built) {
  if (missing()) return null;
  const n = get('SELECT COUNT(*) AS n FROM email_queue').n;
  if (n >= MAX_QUEUE) {
    // Full kö (leverantören har varit nere länge): sammanfattningar och de äldsta får ge plats
    run("DELETE FROM email_queue WHERE id IN (SELECT id FROM email_queue ORDER BY kind='digest' DESC, id LIMIT ?)", n - MAX_QUEUE + 1);
  }
  const id = Number(run('INSERT INTO email_queue(kind,user_id,to_addr,subject,secret,created,tries,next_try) VALUES(?,?,?,?,?,?,0,?)',
    kind, userId ?? null, to, null, built.raw, now(), now()).lastInsertRowid);
  kick();
  return id;
}

// ---------- mottagare ----------
const parse = (s, d) => { try { const v = JSON.parse(s); return v && typeof v === 'object' ? v : d; } catch { return d; } };
export function prefsOf(row) {
  const p = { ...DEFAULT_PREFS, ...parse(row?.email_prefs, {}) };
  for (const k of ['support', 'requests', 'account']) p[k] = p[k] !== false;
  if (!DIGEST.includes(p.digest)) p.digest = 'off';
  return p;
}
/** Huvudkontot för en användare eller profil (profiler har ingen egen adress) */
const rootOf = (uid) => { const u = get('SELECT id, parent_id FROM users WHERE id=?', uid); return u ? (u.parent_id || u.id) : null; };
/** Mottagaren för en användare (eller profilens huvudkonto): { id, name, email, lang, prefs } – null utan bekräftad adress */
export function recipient(uid) {
  const root = rootOf(uid);
  if (root == null) return null;
  const u = get('SELECT id, name, email, email_verified, email_prefs, lang FROM users WHERE id=?', root);
  if (!u?.email || !u.email_verified || !mime.validAddress(u.email)) return null;
  return { id: u.id, name: u.name, email: u.email, lang: u.lang === 'en' ? 'en' : 'sv', prefs: prefsOf(u) };
}

// ---------- token: återställning och bekräftelse (tabellen email_tokens, bara SHA-256 sparas) ----------
/** Ny engångstoken. Tidigare oanvända token av samma slag för användaren slutar gälla. */
export function createToken(kind, uid, email = null, ttl = RESET_TTL) {
  const token = crypto.randomBytes(32).toString('hex');
  tx(() => {
    run('DELETE FROM email_tokens WHERE user_id=? AND kind=?', uid, kind);
    run('INSERT INTO email_tokens(token_hash,kind,user_id,email,created,expires) VALUES(?,?,?,?,?,?)', sha(token), kind, uid, email, now(), now() + ttl);
  });
  run('DELETE FROM email_tokens WHERE expires < ?', now() - 86400);
  return token;
}
/** Giltig token (inte använd, inte utgången) – raden, annars null. Förbrukas inte. */
export function findToken(kind, token) {
  if (!/^[a-f0-9]{64}$/.test(String(token || ''))) return null;
  const r = get('SELECT * FROM email_tokens WHERE token_hash=? AND kind=?', sha(token), kind);
  return r && !r.used_at && r.expires > now() ? r : null;
}
/** Förbrukar token (i en transaktion med ändringen): true bara för den första som hinner */
export const useToken = (r) => Number(run('UPDATE email_tokens SET used_at=? WHERE token_hash=? AND used_at IS NULL', now(), r.token_hash).changes) === 1;

// ---------- avregistrering (List-Unsubscribe) ----------
// Token = <användare>.<slag>.<HMAC>: bara servern kan skapa den, och den gäller bara det slaget för den användaren
export const unsubToken = (uid, kind) => `${uid}.${kind}.${mac(`unsub|${uid}|${kind}`)}`;
export function unsubParse(token) {
  const m = /^(\d{1,12})\.([a-z]{1,20})\.([a-f0-9]{20})$/.exec(String(token || ''));
  if (!m || !UNSUB_KINDS.includes(m[2]) || !macOk(m[3], mac(`unsub|${m[1]}|${m[2]}`))) return null;
  const u = get('SELECT id, name, email_prefs FROM users WHERE id=?', +m[1]);
  return u ? { uid: u.id, kind: m[2], name: u.name, prefs: prefsOf(u) } : null;
}
/** Slutar skicka den här sortens mejl till användaren. Returnerar slaget eller null. */
export function unsubscribe(token) {
  const x = unsubParse(token);
  if (!x) return null;
  const p = { ...x.prefs, [x.kind]: x.kind === 'digest' ? 'off' : false };
  run('UPDATE users SET email_prefs=? WHERE id=?', JSON.stringify(p), x.uid);
  return x.kind;
}

// ---------- svar på supportärenden (server/mailin.js) ----------
// Svarsadressen är brevlådan med en plusadress: support+t<ärende>-<användare>-<HMAC>@domän. Exchange Online levererar
// plusadresser till brevlådan (påslaget som standard) och visar adressen i To – bara servern kan skapa en giltig.
export function replyAddress(ticketId, uid) {
  const c = cfg();
  const box = c.provider === 'graph' ? c.graph.mailbox : '';
  if (!c.receive || !mime.validAddress(box)) return null;
  const [l, d] = box.split('@');
  return `${l.split('+')[0]}+t${ticketId}-${uid}-${mac(`reply|${ticketId}|${uid}`)}@${d}`;
}
/** { ticket, uid } ur en svarsadress (bara en äkta adress till den här brevlådan), annars null */
export function parseReply(address) {
  const c = cfg();
  const box = String(c.graph.mailbox || '').toLowerCase();
  const m = /^([^+@]+)\+t(\d{1,12})-(\d{1,12})-([a-f0-9]{20})@(.+)$/.exec(String(address || '').toLowerCase());
  if (!m || `${m[1]}@${m[5]}` !== box || !macOk(m[4], mac(`reply|${m[2]}|${m[3]}`))) return null;
  return { ticket: +m[2], uid: +m[3] };
}

// ---------- att bygga ett mejl ----------
const server = () => cfg().fromName || 'BraXhn TV';
const link = (hash) => { const b = publicBase(); return b ? b + hash : ''; };
/**
 * Bygger och köar ett mejl. o: { kind, uid?, to, lang, subject, why, ...render-fält, unsub?: slag, replyTo?, headers?, images? }.
 * Returnerar köns id eller null.
 */
async function compose(o) {
  const c = cfg();
  if (missing(c) || !mime.validAddress(o.to)) return null;
  const lang = o.lang === 'en' ? 'en' : 'sv';
  const logo = logoImage();
  const unsubUrl = o.unsub && o.uid ? link(`/api/email/unsubscribe/${unsubToken(o.uid, o.unsub)}`) : '';
  const unsubPage = o.unsub && o.uid ? link(`/#/login/unsub/${unsubToken(o.uid, o.unsub)}`) : '';
  const view = render(lang, { ...o, server: server(), logo: !!logo, unsubUrl: unsubPage, manageUrl: o.unsub ? link('/#/account/email') : '' });
  const headers = {
    'Auto-Submitted': 'auto-generated', 'X-Auto-Response-Suppress': 'All', 'Content-Language': lang,
    ...(unsubUrl ? { 'List-Unsubscribe': `<${unsubUrl}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } : {}),
    ...(o.headers || {})
  };
  const built = mime.build({ from: { address: c.from, name: c.fromName }, to: o.to, replyTo: o.replyTo || null, subject: o.subject,
    text: view.text, html: view.html, images: [...(logo ? [logo] : []), ...(o.images || [])], headers });
  return enqueue(o.kind, o.uid ?? null, o.to, built);
}
/** Affischen som inbäddad bild (liten variant, högst 120 kB) eller null */
async function poster(id, cid) {
  try {
    const src = path.join(IMAGES, `${+id}-poster.jpg`);
    if (!fs.existsSync(src)) return null;
    const f = await sized(src, 160, 1500).catch(() => src);
    const data = fs.readFileSync(f || src);
    return data.length <= 120 * 1024 ? { cid, type: 'image/jpeg', data } : null;
  } catch { return null; }
}
const T = (lang, s, v) => tr(lang, s, v);

// ---------- utskicken ----------
/** Bekräfta en ny adress: länk till #/login/verify/<token> (24 h, engångs) */
export async function sendVerify(uid, address, lang) {
  const token = createToken('verify', uid, address, VERIFY_TTL);
  const url = link(`/#/login/verify/${token}`);
  if (!url) throw err(400, 'Servern har ingen publik adress för länken. Ange den under Administration → Inställningar');
  const name = get('SELECT name FROM users WHERE id=?', uid)?.name || '';
  return compose({ kind: 'verify', uid, to: address, lang, subject: T(lang, 'Bekräfta din e-postadress'),
    title: T(lang, 'Bekräfta din e-postadress'), preheader: T(lang, 'Ett klick så är adressen klar att användas.'),
    lines: [T(lang, 'Hej {name}!', { name }), T(lang, 'Du har lagt till den här adressen för ditt konto på {server}. Tryck på knappen för att bekräfta att den är din.', { server: server() })],
    button: { label: T(lang, 'Bekräfta adressen'), url }, note: T(lang, 'Länken gäller i 24 timmar. Var det inte du? Då kan du strunta i mejlet. Adressen används inte.'),
    why: T(lang, 'Du får det här mejlet för att adressen lades till för ett konto.') });
}
/** Länk för att välja ett nytt lösenord: #/login/reset/<token> (30 min, engångs) */
export async function sendReset(u, token, lang) {
  const url = link(`/#/login/reset/${token}`);
  if (!url) { console.warn('[e-post] lösenordsåterställning: servern har ingen publik adress för länken (Administration → Inställningar)'); return null; }
  return compose({ kind: 'reset', uid: u.id, to: u.email, lang, subject: T(lang, 'Välj ett nytt lösenord'),
    title: T(lang, 'Välj ett nytt lösenord'), preheader: T(lang, 'Någon bad om att få byta lösenordet för {name}.', { name: u.name }),
    lines: [T(lang, 'Hej {name}!', { name: u.name }), T(lang, 'Någon (förhoppningsvis du) bad om att få välja ett nytt lösenord för ditt konto på {server}.', { server: server() })],
    button: { label: T(lang, 'Välj nytt lösenord'), url },
    note: T(lang, 'Länken gäller i 30 minuter och bara en gång. När du bytt lösenord loggas alla enheter ut. Bad du inte om det här? Strunta i mejlet, lösenordet ändras inte.'),
    why: T(lang, 'Du får det här mejlet för att någon bad om att få byta lösenordet för ditt konto.') });
}
/** Inbjudan per e-post (administratören skrev adressen när inbjudan skapades) */
export async function sendInvite(address, url, { lang = 'sv', by = '', days = 7 } = {}) {
  if (!kindOn('invite')) return null;
  return compose({ kind: 'invite', to: address, lang, subject: T(lang, 'Du är inbjuden till {server}', { server: server() }),
    title: T(lang, 'Du är inbjuden till {server}', { server: server() }), preheader: T(lang, 'Skapa ditt konto och börja titta.'),
    lines: [by ? T(lang, '{by} har bjudit in dig att titta på filmer och serier, lyssna på musik och mer på {server}.', { by, server: server() })
      : T(lang, 'Du har blivit inbjuden att titta på filmer och serier, lyssna på musik och mer på {server}.', { server: server() }),
    T(lang, 'Tryck på knappen och välj ett namn och ett lösenord.')],
    button: { label: T(lang, 'Skapa mitt konto'), url }, note: T(lang, 'Inbjudan gäller i {days} dagar och kan bara användas en gång.', { days }),
    why: T(lang, 'Du får det här mejlet för att någon skrev in din adress i en inbjudan.') });
}

const STATUS_TITLE = {
  reply: 'Ditt ärende har fått svar', needinfo: 'Teamet har en fråga om ditt ärende', working: 'Teamet arbetar med ditt ärende', fixed: 'Ditt ärende är åtgärdat',
  approved: 'Ditt ärende är skickat till teamet', rejected: 'Ditt ärende skickades inte vidare', reopened: 'Ditt ärende har öppnats igen'
};
const threadOf = (r) => { const t = parse(r.thread, []); return Array.isArray(t) ? t : []; };
const ticketTitle = (r) => (r.title || String(r.text || '').split('\n')[0]).slice(0, 80) || '…';
const canReply = (r) => r.status === 'needinfo' && !threadOf(r).some(m => m.pending);
/** Till den som rapporterade: svar eller ny status i ärendet (support.js, samma tillfällen som push-notisen) */
export async function supportOwner(r, what, version = null) {
  if (!r || !kindOn('support') || !STATUS_TITLE[what]) return null;
  const to = recipient(r.user_id);
  if (!to || !to.prefs.support) return null;
  const lang = to.lang;
  const last = [...threadOf(r)].reverse().find(m => m.from !== 'user' && m.text);
  const reply = canReply(r) ? replyAddress(r.id, r.user_id) : null;
  const title = what === 'fixed' && version ? T(lang, 'Ditt ärende är åtgärdat i {v}', { v: version }) : T(lang, STATUS_TITLE[what]);
  return compose({ kind: 'support', uid: to.id, to: to.email, lang, unsub: 'support', replyTo: reply,
    subject: `[#${r.id}] ${title}`, title, preheader: ticketTitle(r),
    lines: [T(lang, 'Ärende #{id}: {title}', { id: r.id, title: ticketTitle(r) })],
    quote: last ? { label: last.from === 'team' ? T(lang, 'Svar från teamet') : T(lang, 'Svar från administratören'), text: String(last.text).slice(0, 4000) } : null,
    button: { label: T(lang, 'Öppna ärendet'), url: link('/#/support') },
    note: reply ? T(lang, 'Svara på det här mejlet för att svara i ärendet. Skriv ditt svar överst, resten tas bort.') : '',
    headers: { References: `<ticket-${r.id}@${mime.validAddress(cfg().from) ? cfg().from.split('@')[1] : 'braxhn.local'}>` },
    why: T(lang, 'Du får det här mejlet för att du skickade ärendet från {server}.', { server: server() }) });
}
/** Till administratörerna: nytt ärende eller nytt svar att granska (support.js noticeReview) */
export async function supportAdmins(r, event) {
  if (!r || !kindOn('support')) return 0;
  let n = 0;
  const who = get('SELECT name FROM users WHERE id=?', r.user_id)?.name || '?';
  const msgTxt = event === 'reply' ? [...threadOf(r)].reverse().find(m => m.pending)?.text || '' : r.text;
  for (const a of all('SELECT id FROM users WHERE is_admin=1 AND parent_id IS NULL AND id<>?', r.user_id)) {
    const to = recipient(a.id);
    if (!to || !to.prefs.support) continue;
    const lang = to.lang;
    const title = event === 'reply' ? T(lang, 'Nytt svar att granska') : T(lang, 'Nytt ärende att granska');
    const reply = canReply(r) ? replyAddress(r.id, a.id) : null;
    if (await compose({ kind: 'support', uid: to.id, to: to.email, lang, unsub: 'support', replyTo: reply,
      subject: `[#${r.id}] ${title}`, title, preheader: ticketTitle(r),
      lines: [T(lang, 'Ärende #{id} från {name}: {title}', { id: r.id, name: who, title: ticketTitle(r) }), T(lang, 'Inget skickas till teamet förrän du har godkänt det.')],
      quote: msgTxt ? { label: event === 'reply' ? T(lang, 'Svaret') : T(lang, 'Meddelandet'), text: String(msgTxt).slice(0, 4000) } : null,
      button: { label: T(lang, 'Granska i Administration'), url: link('/#/admin/support') },
      headers: { References: `<ticket-${r.id}@${cfg().from.split('@')[1] || 'braxhn.local'}>` },
      why: T(lang, 'Du får det här mejlet för att du är administratör på {server}.', { server: server() }) })) n++;
  }
  return n;
}
/** Till den som önskade: titeln finns nu. o = { title, itemId? (affisch och länk), what: 'watch'|'listen'|'read' } */
export async function requestDone(uid, o) {
  if (!uid || !kindOn('requests')) return null;
  const to = recipient(uid);
  if (!to || !to.prefs.requests) return null;
  const lang = to.lang;
  const img = o.itemId ? await poster(o.itemId, 'p' + o.itemId) : null;
  const url = link(o.itemId ? `/#/item/${+o.itemId}` : '/#/requests');
  const head = { watch: 'Finns nu att titta på', listen: 'Finns nu att lyssna på', read: 'Finns nu att läsa' }[o.what] || 'Finns nu att titta på';
  const forName = get('SELECT name FROM users WHERE id=?', uid)?.name;
  return compose({ kind: 'requests', uid: to.id, to: to.email, lang, unsub: 'requests',
    subject: `${T(lang, head)}: ${o.title}`, title: T(lang, head), preheader: o.title,
    lines: [forName && forName !== to.name ? T(lang, '{title} som {name} önskade finns nu i biblioteket.', { title: o.title, name: forName }) : T(lang, '{title} som du önskade finns nu i biblioteket.', { title: o.title })],
    items: [{ title: o.title, cid: img ? img.cid : null, url }], images: img ? [img] : [],
    button: { label: T(lang, 'Öppna i BraXhn TV'), url },
    why: T(lang, 'Du får det här mejlet för att du önskade titeln på {server}.', { server: server() }) });
}
const ACCOUNT = {
  password: ['Ditt lösenord har ändrats', 'Lösenordet för {name} ändrades {when}. Alla andra enheter har loggats ut.'],
  password_admin: ['Ditt lösenord har ändrats', 'En administratör har gett {name} ett nytt lösenord {when}. Alla enheter har loggats ut.'],
  reset: ['Ditt lösenord har ändrats', 'Lösenordet för {name} ändrades {when} med en länk från e-post. Alla enheter har loggats ut.'],
  login: ['Ny inloggning utanför hemmet', '{name} loggade in från {ip} {when} ({detail}).'],
  '2fa_disabled': ['Tvåstegsverifiering avstängd', 'Tvåstegsverifieringen för {name} stängdes av {when}.'],
  passkey_added: ['Ny passkey tillagd', 'En ny passkey lades till för {name} {when}.'],
  email_changed: ['Din e-postadress har ändrats', 'E-postadressen för {name} ändrades {when} till {email}. Mejl från {server} går nu dit.']
};
const lastLogin = new Map();
/** Viktig kontohändelse till kontots egen adress (o = { ip, detail, email, to? (en annan adress, t.ex. den gamla) }) */
export async function accountEvent(uid, what, o = {}) {
  if (!ACCOUNT[what] || !kindOn('account')) return null;
  const r = recipient(uid);
  const to = o.to ? { ...(r || {}), email: o.to, id: rootOf(uid), lang: r?.lang || 'sv', prefs: r?.prefs || DEFAULT_PREFS } : r;
  if (!to?.email || !to.prefs.account) return null;
  if (what === 'login') {
    const k = `${uid}|${o.ip}`;
    if ((lastLogin.get(k) || 0) > Date.now()) return null;
    lastLogin.set(k, Date.now() + 6 * 3600e3);
    if (lastLogin.size > 5000) lastLogin.delete(lastLogin.keys().next().value);
  }
  const lang = to.lang;
  const name = get('SELECT name FROM users WHERE id=?', uid)?.name || to.name || '';
  const when = new Date().toLocaleString(lang === 'en' ? 'en-GB' : 'sv-SE', { dateStyle: 'medium', timeStyle: 'short' });
  const [head, body] = ACCOUNT[what];
  return compose({ kind: 'account', uid: to.id, to: to.email, lang, unsub: 'account', subject: T(lang, head), title: T(lang, head),
    lines: [T(lang, body, { name, when, ip: o.ip || T(lang, 'okänd adress'), detail: o.detail || '', email: o.email || '', server: server() }),
      T(lang, 'Var det inte du? Logga in och byt lösenord, och be administratören att logga ut alla enheter.')],
    button: { label: T(lang, 'Öppna Mitt konto'), url: link('/#/account') },
    why: T(lang, 'Du får det här mejlet för att det gäller säkerheten för ditt konto på {server}.', { server: server() }) });
}
/** Säkerhetsloggen (auth.js auditHooks): kontohändelser till den som berörs */
export function onAudit(event, { user, ip, detail }) {
  try {
    if (!user?.id || !configured()) return;
    const remote = ip && !isPrivate(ip);
    if (event === 'password_changed') accountEvent(user.id, 'password').catch(() => {});
    else if (event === '2fa_disabled' || event === 'passkey_added') accountEvent(user.id, event).catch(() => {});
    else if (event === 'login_ok' && remote) accountEvent(user.id, 'login', { ip, detail }).catch(() => {});
  } catch {}
}

/** Svaret via e-post kunde inte läggas in i ärendet: ett kort besked till avsändaren (bara en känd, bekräftad adress) */
export async function replyFailed(uid, ticketId, reason) {
  const to = recipient(uid);
  if (!to) return null;
  const lang = to.lang;
  return compose({ kind: 'support', uid: to.id, to: to.email, lang, subject: `[#${ticketId}] ${T(lang, 'Ditt svar kom inte fram')}`, title: T(lang, 'Ditt svar kom inte fram'),
    lines: [T(lang, 'Svaret på ärende #{id} kunde inte läggas in: {reason}', { id: ticketId, reason: T(lang, reason) }), T(lang, 'Öppna ärendet i BraXhn TV för att se var det står.')],
    button: { label: T(lang, 'Öppna ärendet'), url: link(to.id === rootOf(uid) && get('SELECT is_admin FROM users WHERE id=?', uid)?.is_admin ? '/#/admin/support' : '/#/support') },
    why: T(lang, 'Du får det här mejlet för att du svarade på ett mejl om ett ärende.') });
}

// ---------- nya filmer och serier (sammanfattning) ----------
const hooks = { allowed: () => true };
/** allowed(uid, item): får profilen se titeln (bibliotek och åldersgräns) – kopplas in i app.js */
export const setAllowed = (fn) => { hooks.allowed = fn; };
/** Det som lagts till sedan since och som uid får se: [{ id, kind, title, year, newEpisodes? }] (högst max) */
export function newFor(uid, since, max = 20) {
  const movies = all(`SELECT i.* FROM items i JOIN libraries l ON l.id=i.library_id WHERE i.kind='movie' AND i.added > ? AND i.version_of IS NULL
    AND i.missing_since IS NULL AND l.type='movie' AND COALESCE(l.home_video,0)=0 ORDER BY i.added DESC LIMIT 200`, since);
  const eps = all(`SELECT s.*, COUNT(e.id) AS n, MAX(e.added) AS last_added FROM items e JOIN items s ON s.id=e.parent_id JOIN libraries l ON l.id=e.library_id
    WHERE e.kind='episode' AND e.added > ? AND e.version_of IS NULL AND e.missing_since IS NULL AND l.type='show' GROUP BY s.id ORDER BY last_added DESC LIMIT 200`, since);
  const out = [];
  for (const m of movies) if (hooks.allowed(uid, m)) out.push({ id: m.id, kind: 'movie', title: m.title, year: m.year, added: m.added });
  for (const s of eps) if (hooks.allowed(uid, s)) out.push({ id: s.id, kind: 'show', title: s.title, year: s.year, newEpisodes: s.n, added: s.last_added });
  return out.sort((a, b) => b.added - a.added).slice(0, max);
}
/** Sammanfattningen för en användare, om det är dags (dagligen eller veckovis efter klockan 8). Returnerar köns id eller null. */
export async function digestFor(uid, at = new Date()) {
  const u = get('SELECT id, parent_id, email_digest_at FROM users WHERE id=?', uid);
  if (!u || u.parent_id) return null;
  const to = recipient(uid);
  if (!to || to.prefs.digest === 'off' || !kindOn('digest')) return null;
  const t = Math.floor(at.getTime() / 1000);
  // Första gången: räkna från nu (ingen sammanfattning av hela biblioteket)
  if (!u.email_digest_at) { run('UPDATE users SET email_digest_at=? WHERE id=?', t, uid); return null; }
  const gap = to.prefs.digest === 'weekly' ? 7 * 86400 : 86400;
  if (t - u.email_digest_at < gap - 3600 || at.getHours() < 8) return null;
  const list = newFor(uid, u.email_digest_at);
  run('UPDATE users SET email_digest_at=? WHERE id=?', t, uid);
  if (!list.length) return null;
  const lang = to.lang;
  const imgs = [];
  for (const x of list.slice(0, 12)) { const p = await poster(x.id, 'p' + x.id); if (p) { imgs.push(p); x.cid = p.cid; } }
  const head = to.prefs.digest === 'weekly' ? T(lang, 'Nytt den här veckan') : T(lang, 'Nytt sedan i går');
  return compose({ kind: 'digest', uid: to.id, to: to.email, lang, unsub: 'digest', subject: `${head} – ${server()}`, title: head,
    preheader: list.slice(0, 3).map(x => x.title).join(', '),
    lines: [list.length === 1 ? T(lang, 'En ny titel har lagts till i biblioteket.') : T(lang, '{n} nya titlar har lagts till i biblioteket.', { n: list.length })],
    items: list.map(x => ({ title: `${x.title}${x.year ? ` (${x.year})` : ''}`, cid: x.cid || null, url: link(`/#/item/${x.id}`),
      sub: x.kind === 'movie' ? T(lang, 'Film') : x.newEpisodes === 1 ? T(lang, 'Ett nytt avsnitt') : T(lang, '{n} nya avsnitt', { n: x.newEpisodes }) })),
    images: imgs, button: { label: T(lang, 'Öppna BraXhn TV'), url: link('/#/') },
    why: to.prefs.digest === 'weekly' ? T(lang, 'Du får det här mejlet en gång i veckan för att du valt det under Mitt konto.') : T(lang, 'Du får det här mejlet en gång om dagen för att du valt det under Mitt konto.') });
}
/** Går igenom alla som valt sammanfattning (en gång i timmen) */
export async function digestTick(at = new Date()) {
  if (!kindOn('digest')) return 0;
  let n = 0;
  for (const r of all("SELECT id FROM users WHERE parent_id IS NULL AND email IS NOT NULL AND email_verified=1 AND email_prefs LIKE '%digest%'")) {
    try { if (await digestFor(r.id, at)) n++; } catch (e) { console.warn('[e-post] sammanfattning:', e.message); }
  }
  return n;
}
setInterval(() => { digestTick().catch(() => {}); }, 3600e3).unref();

// ---------- testmejl ----------
/** Skickar ett testmejl direkt (utan kö) så att administratören ser felet. Provar också läsbehörigheten när svar tas emot. */
export async function testSend(to, lang = 'sv') {
  const c = cfg();
  const m = missing(c);
  if (m) throw err(400, m);
  if (!mime.validAddress(to)) throw err(400, 'Ange en e-postadress att skicka testmejlet till');
  const logo = logoImage();
  const view = render(lang, { server: server(), logo: !!logo, title: T(lang, 'Det fungerar!'), lines: [T(lang, 'Så här ser mejl från {server} ut. Inställningarna för e-post är rätt.', { server: server() })],
    why: T(lang, 'Du får det här mejlet för att någon tryckte på Skicka testmejl under Administration → E-post.') });
  const built = mime.build({ from: { address: c.from, name: c.fromName }, to, subject: T(lang, 'Testmejl från {server}', { server: server() }), text: view.text, html: view.html,
    images: logo ? [logo] : [], headers: { 'Auto-Submitted': 'auto-generated' } });
  try { await deliver(c, built, to); }
  catch (e) { setStatus({ lastError: String(e.message).slice(0, 300), lastErrorAt: now() }); throw err(502, e.message); }
  const st = status();
  setStatus({ lastOk: now(), sent: (st.sent || 0) + 1, lastKind: 'test' });
  let read = null;
  if (c.receive) { try { await graph.canRead(c.graph); read = true; } catch (e) { read = e.message; } }
  return { ok: true, read };
}
