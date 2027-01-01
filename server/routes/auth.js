// Status, första kontot, inloggning, lösenord, tvåstegsverifiering, sessioner, passkeys och profiler (hushåll).
import crypto from 'node:crypto';
import { get, getSetting, setSetting, run, now, all, tx } from '../db.js';
import * as privacy from '../privacy.js';
import { send, fail, readJson, clientIp, rateIp, isHttps, isPrivate, viaPortForward, str, strNum } from '../util.js';
import { weakPassword, hashPw, audit, cookieHeader, createSession, ipBlocked, userLocked, noteFail, checkPw, dummyCheck, require2faRemote, verifyTotp, useRecoveryCode, clearFails, clearCookies, newTotpSecret, totpUri, newRecoveryCodes, listSessions, ipKey, endSessions,
  quickConnectOn, qcCreate, qcFind, qcFindCode, qcApprove, qcRemove, QC_TTL } from '../auth.js';
import { hasTmdb } from '../scanner.js';
import * as pk from '../passkeys.js';
import * as updates from '../updates.js';
import { VERSION } from '../updates.js';
import { donateUrlFor } from '../project.js';
import * as screen from '../screentime.js';
import { reqLang } from '../i18n.js';
import { revokeHousehold as revokeSubsonicHousehold } from '../subsonic.js';
import { revokeHousehold as revokeOpdsHousehold } from '../opds.js';
import * as invites from '../invites.js';
import * as email from '../email.js';
import { kidsHaveChannels } from '../iptv/channels.js';
import { vodAllowed } from '../iptv/vod.js';
import { requestFormats as bookRequestFormats } from '../readarr.js';
import * as family from '../familyfilter.js';
import * as sso from '../sso.js';
import * as localaddr from '../localaddr.js';
import { atHomeForQuality } from '../homewan.js';
import { route, pub, isTrusted, pwBlocked, adminAnywhere, user, has2fa, curateHere, curateAnywhere } from '../http/router.js';
import { ctx, householdRoot, canManage, setupPending, canDownload, recheckStreams } from '../http/context.js';

// Hälsokontroll (Docker HEALTHCHECK): databasen måste svara, annars startas containern om
route('GET', '/api/health', pub, (c) => {
  try { get('SELECT 1'); } catch (e) { return send(c.res, 503, { ok: false, error: 'Databasen svarar inte' }); }
  send(c.res, 200, { ok: true });
});
// API-version för apparna (docs/api.md): höjs bara om något som installerade appar läser måste ändras.
// Inom samma version får fält bara läggas till – test/api-contract.test.js kontrollerar det apparna avkodar.
const API_VERSION = 1;
// Adressen en administratör öppnar servern på direkt i hemnätet (Hemma via den publika adressen, server/localaddr.js)
const learnLocal = (c) => { if (c.user?.is_admin) localaddr.learn(c.req, c.user); };
route('GET', '/api/status', pub, (c) => { learnLocal(c); send(c.res, 200, {
  api: API_VERSION,
  // Avslöja inte för utomstående att servern är nyinstallerad
  needsSetup: isTrusted(c.req) && !get('SELECT 1 FROM users LIMIT 1'), version: VERSION, name: 'BraXhn TV',
  // Utanför hemmet för kvaliteten: webbspelaren mäter då uppkopplingen och anpassar kvaliteten (även musikens bithastighet och Snabbare hemma) – homewan.js, bara kvalitet
  remote: c.user ? !atHomeForQuality(c.req) : undefined,
  publicUrl: getSetting('public_url', process.env.PUBLIC_URL || '') || null,
  quickConnect: quickConnectOn(), // "Logga in med kod" på inloggningssidan
  // "Glömt lösenordet?" på inloggningssidan (nytt fält): servern kan skicka en länk med e-post (email.js)
  passwordReset: email.kindOn('reset'),
  // Samma länk "Stöd projektet" på toppnivå – apparna läser den här (samma regler som user.donateUrl)
  donateUrl: c.user ? donateUrlFor(c.user) || undefined : undefined,
  user: c.user ? { id: c.user.id, name: c.user.name, is_admin: c.user.is_admin, totp: !!c.user.totp_enabled,
    profiles: get('SELECT COUNT(*) AS n FROM users WHERE id=? OR parent_id=?', c.user.parent_id || c.user.id, c.user.parent_id || c.user.id).n,
    kid: c.user.max_age != null, maxAge: c.user.max_age ?? null,
    // Antal barnprofiler under huvudkontot (Föräldraöversikten i menyn, nytt fält) – 0 för profiler och barn
    kidProfiles: c.user.parent_id == null && c.user.max_age == null ? get('SELECT COUNT(*) AS n FROM users WHERE parent_id=? AND max_age IS NOT NULL', c.user.id).n : 0,
    // Webbklientens språk (nytt fält): 'sv' | 'en', null = inte valt (svenska; sätts från webbläsaren vid första inloggningen)
    lang: c.user.lang || null,
    // Rättigheter per användare (perms.js): webben döljer nedladdning när den inte är tillåten (nytt fält)
    canDownload: canDownload(c.user.id),
    // Originalfilen (Ladda ner): inte för profiler med skärmtid – tiden kan inte räknas (routes/playback.js). Nytt fält.
    canDownloadFile: canDownload(c.user.id) && !screen.rulesFor(c.user.id),
    // Länken "Stöd projektet" (server/project.js, nytt fält): saknas för barnprofiler, när den är avslagen eller inte satt
    donateUrl: donateUrlFor(c.user) || undefined,
    adminHere: !!c.user.is_admin && (adminAnywhere() || isTrusted(c.req)),
    // Får rätta matchning och metadata härifrån (även utanför hemmet med tvåstegsverifiering – nytt fält)
    curateHere: curateHere(c.user, c.req),
    // Administratör som inte får rätta härifrån: varför (webben visar en förklaring i stället för att dölja knapparna)
    curateBlocked: c.user.is_admin && !curateHere(c.user, c.req) ? (curateAnywhere() ? 'no2fa' : 'off') : undefined,
    // Installationsguiden är inte klar: startsidan visar "Slutför installationen" (bara för administratörer som får administrera här)
    setupPending: !!c.user.is_admin && (adminAnywhere() || isTrusted(c.req)) && setupPending(),
    update: c.user.is_admin && updates.info().available ? updates.state.latest : null,
    streaming: c.user.max_age == null && hasTmdb(), screenTime: screen.inLang(screen.status(c.user.id), reqLang(c.req)),
    liveTv: c.user.max_age == null ? !!get('SELECT 1 FROM channels c JOIN tuners t ON t.id=c.tuner_id WHERE t.enabled=1 AND c.hidden=0 LIMIT 1') : kidsHaveChannels(c.user),
    // Böcker som går att önska via Readarr (nytt fält): ['ebook', 'audiobook'], tomt för barnprofiler och utan Readarr
    bookRequests: bookRequestFormats(c.user),
    iptvVod: !!get("SELECT 1 FROM iptv_vod v JOIN tuners t ON t.id=v.tuner_id WHERE t.enabled=1 LIMIT 1") && vodAllowed(c.user) } : null
}); });
// Webbklientens språk för profilen (Mitt konto → Språk). Sidan (index.html) väljs efter det, se pageLang i http/router.js.
route('PUT', '/api/me/lang', user, async (c) => {
  const { lang } = await readJson(c.req);
  if (!['sv', 'en'].includes(lang)) return fail(c.res, 400, 'Okänt språk');
  run('UPDATE users SET lang=? WHERE id=?', lang, c.user.id);
  send(c.res, 200, { ok: true, lang });
});
route('POST', '/api/setup', pub, async (c) => {
  // Förhindra att någon utifrån hinner skapa adminkontot på en nyinstallerad server
  if (!isTrusted(c.req)) return fail(c.res, 403, 'Det första kontot kan bara skapas från hemnätverket');
  // Via Dockers vidarebefordran (t.ex. IPv6 från internet) ser alla ut att komma från värden – kan vara vem som helst
  if (viaPortForward(c.req)) return fail(c.res, 403, 'Det första kontot kan inte skapas via den här adressen. Öppna servern med dess IPv4-adress i hemnätet, t.ex. http://192.168.1.10:8420.');
  if (get('SELECT 1 FROM users LIMIT 1')) return fail(c.res, 403, 'Redan konfigurerad');
  const { name, password } = await readJson(c.req);
  if (!str(name).trim()) return fail(c.res, 400, 'Namn krävs');
  const weak = weakPassword(password, name); if (weak) return fail(c.res, 400, weak);
  const hash = await hashPw(strNum(password));
  // Atomiskt: skapas bara om det fortfarande inte finns några användare (två samtidiga förfrågningar)
  const r = run('INSERT INTO users(name,pass,is_admin,created,pw_changed) SELECT ?,?,1,?,? WHERE NOT EXISTS (SELECT 1 FROM users)', name.trim(), hash, now(), now());
  if (!r.changes) return fail(c.res, 403, 'Redan konfigurerad');
  const id = Number(r.lastInsertRowid);
  setSetting('setup_done', '0'); // installationsguiden (#/setup) väntar
  audit('setup', { user: { id, name }, ip: clientIp(c.req) });
  send(c.res, 200, { ok: true }, { 'Set-Cookie': cookieHeader(createSession(id, 'web', { ua: c.req.headers['user-agent'], ip: clientIp(c.req) }), isHttps(c.req)) });
});

route('POST', '/api/login', pub, async (c) => {
  const ip = clientIp(c.req), rip = rateIp(c.req); // rip: gissningsspärrens adress (påhittad hemadress räknas på avsändaren)
  const { name, password, app, code, remember } = await readJson(c.req);
  const uname = str(name).trim().slice(0, 64), pw = strNum(password);
  const generic = () => fail(c.res, 401, 'Fel namn eller lösenord');
  if (ipBlocked(rip)) { audit('login_denied', { ip, detail: 'ip-spärr' }); return fail(c.res, 429, 'För många försök. Vänta en stund och försök igen'); }
  // Kontospärren gäller inte från hemnätet – annars kan en angripare låsa ute dig från ditt eget nät
  if (userLocked(uname) && !isTrusted(c.req)) { noteFail(rip); audit('login_locked', { ip, user: { name: uname } }); return fail(c.res, 429, 'För många försök. Vänta en stund och försök igen'); }
  const u0 = get('SELECT * FROM users WHERE name=?', uname);
  let u = u0 && !u0.parent_id ? u0 : null; // profiler nås bara via profilbyte i sitt hushåll
  let ok = u ? await checkPw(pw, u.pass) : await dummyCheck(pw);
  // Enkel inloggning (sso.js): "bara administratörer med lösenord" – andra loggar in via leverantören (LDAP nedan eller
  // "Logga in med …"). Administratörernas lokala lösenord fungerar alltid (reservinloggning).
  const adminOnly = ok && !u.is_admin && sso.localLogin() === 'admin';
  if (adminOnly) ok = false;
  // LDAP: samma formulär. Lokala konton provas först; ett lokalt konto tas aldrig över av en LDAP-användare med samma
  // namn – då krävs bekräftelse med det lokala lösenordet (biljett, #/login/link/…).
  let via = null, ldapDown = false;
  if (!ok && uname && pw && sso.ldapProviders().length) {
    const l = await sso.ldapLogin(uname, pw);
    if (l?.id) {
      const bc = sso.bindCookie(); // biljetten gäller bara i den här webbläsaren
      const r = await sso.resolve(l.p, l.id, { hashPw: () => hashPw(crypto.randomBytes(24).toString('hex')), remember: remember !== false, app: !!app, bind: bc.bind });
      if (r.deny) { audit('login_denied', { ip, user: { name: uname }, detail: `${l.p.name}: ${r.deny}` }); return fail(c.res, 403, r.deny); }
      if (r.ticket) { audit('sso_link_pending', { ip, user: { name: r.account }, detail: l.p.name }); return send(c.res, 409, { error: 'Det finns redan ett konto med samma namn', needLink: true, ticket: r.ticket, account: r.account, provider: l.p.name }, { 'Set-Cookie': sso.ticketCookie(bc.value, isHttps(c.req)) }); }
      if (r.created) audit('sso_user_created', { ip, user: get('SELECT id, name FROM users WHERE id=?', r.uid), detail: l.p.name });
      u = get('SELECT * FROM users WHERE id=?', r.uid); ok = !!u; via = l.p.name;
    } else if (l?.error) ldapDown = true;
  }
  if (!ok && adminOnly) { audit('login_denied', { ip, user: u0, detail: 'lösenord bara för administratörer' }); return fail(c.res, 403, 'Logga in med enkel inloggning, lösenordsinloggning är bara för administratörer'); }
  if (!ok) {
    const locked = noteFail(rip, isTrusted(c.req) ? null : uname);
    audit('login_fail', { ip, user: { id: u?.id, name: uname }, detail: locked ? 'kontot spärrat tillfälligt för inloggning utifrån' : ldapDown ? 'LDAP-servern svarar inte' : null });
    if (ldapDown && !u) return fail(c.res, 503, 'Inloggningen via katalogtjänsten (LDAP) fungerar inte just nu. Försök igen om en stund');
    return generic();
  }
  // Läs om 2FA-fälten efter den långsamma lösenordskontrollen: två samtidiga inloggningar får inte
  // använda samma engångskod eller återställningskod (resten av routen är synkron)
  Object.assign(u, get('SELECT totp_enabled, totp_secret, totp_last, recovery FROM users WHERE id=?', u.id));
  const remote = !isTrusted(c.req);
  if (remote && !u.remote_allowed) { audit('login_denied', { ip, user: u, detail: 'fjärråtkomst ej tillåten' }); return fail(c.res, 403, 'Ditt konto får bara användas på hemnätverket'); }
  if (remote && require2faRemote() && !u.totp_enabled) { audit('login_denied', { ip, user: u, detail: '2FA krävs utifrån' }); return fail(c.res, 403, 'Tvåstegsverifiering krävs för inloggning utanför hemmet. Aktivera den under Mitt konto från hemnätet.'); }
  if (u.totp_enabled) {
    if (!code) return send(c.res, 401, { error: 'Ange koden från din autentiseringsapp', need2fa: true });
    const step = verifyTotp(u.totp_secret, code, u.totp_last);
    if (step > 0) run('UPDATE users SET totp_last=? WHERE id=?', step, u.id);
    else if (useRecoveryCode(u, code)) audit('2fa_recovery_used', { ip, user: u });
    else {
      const locked = noteFail(rip, uname);
      audit('login_fail', { ip, user: u, detail: 'fel tvåstegskod' + (locked ? ', kontot spärrat tillfälligt' : '') });
      return send(c.res, 401, { error: 'Fel kod', need2fa: true });
    }
  }
  clearFails(uname);
  audit('login_ok', { ip, user: u, detail: (app ? 'app' : 'webb') + (via ? ', ' + via : '') });
  const meta = { ua: c.req.headers['user-agent'], ip };
  const pwOld = !via && weakPassword(pw, u.name) ? true : false; // LDAP-lösenordet ägs av katalogen

  if (app) return send(c.res, 200, { ok: true, token: createSession(u.id, 'app', meta), user: { id: u.id, name: u.name, is_admin: u.is_admin }, weakPassword: pwOld });
  const keep = remember !== false; // äldre klienter skickar inget: håll inloggad som förut
  send(c.res, 200, { ok: true, weakPassword: pwOld }, { 'Set-Cookie': cookieHeader(createSession(u.id, 'web', { ...meta, remember: keep }), isHttps(c.req), keep) });
});
// ---------- Inbjudningslänkar (server/invites.js) ----------
// Länken <adress>/#/invite/<token> öppnar webbens vy för att skapa konto. Gissning spärras som inloggning (ipBlocked/noteFail):
// ogiltig, använd och utgången inbjudan ger samma svar. Kontot får inbjudans rättigheter och blir aldrig administratör.
const inviteGone = (c, ip) => { noteFail(ip); audit('invite_invalid', { ip }); return fail(c.res, 404, 'Inbjudan är ogiltig, redan använd eller har gått ut'); };
route('GET', '/api/invite/:token', pub, (c) => {
  const ip = clientIp(c.req), rip = rateIp(c.req);
  if (ipBlocked(rip)) return fail(c.res, 429, 'För många försök. Vänta en stund och försök igen');
  const r = invites.find(c.p.token);
  if (!r) return inviteGone(c, rip);
  const p = invites.normPerms(JSON.parse(r.perms || '{}'));
  send(c.res, 200, { valid: true, expires: r.expires, name: 'BraXhn TV', homeOnly: !p.remoteAllowed, atHome: isTrusted(c.req) });
});
route('POST', '/api/invite/:token', pub, async (c) => {
  const ip = clientIp(c.req), rip = rateIp(c.req);
  if (ipBlocked(rip)) return fail(c.res, 429, 'För många försök. Vänta en stund och försök igen');
  const r = invites.find(c.p.token);
  if (!r) return inviteGone(c, rip);
  const { name, password, app, remember } = await readJson(c.req);
  const nm = str(name).replace(/[\u0000-\u001f]/g, '').trim();
  if (!nm || nm.length > 64) return fail(c.res, 400, 'Ange ett namn (högst 64 tecken)');
  const weak = weakPassword(password, nm); if (weak) return fail(c.res, 400, weak);
  const p = invites.normPerms(JSON.parse(r.perms || '{}'));
  const remote = !isTrusted(c.req);
  if (remote && !p.remoteAllowed) return fail(c.res, 403, 'Den här inbjudan gäller bara hemnätverket. Öppna länken hemma');
  if (remote && require2faRemote()) return fail(c.res, 403, 'Servern kräver tvåstegsverifiering utanför hemmet. Öppna länken hemma och aktivera den under Mitt konto');
  let uid;
  try { uid = invites.accept(c.p.token, nm, await hashPw(strNum(password))); }
  catch (e) { if (e.status === 410) return inviteGone(c, rip); return fail(c.res, e.status || 400, e.message); }
  audit('invite_used', { ip, user: { id: uid, name: nm }, detail: r.note || null });
  const meta = { ua: c.req.headers['user-agent'], ip };
  if (app) return send(c.res, 200, { ok: true, token: createSession(uid, 'app', meta), user: { id: uid, name: nm, is_admin: 0 } });
  const keep = remember !== false;
  send(c.res, 200, { ok: true }, { 'Set-Cookie': cookieHeader(createSession(uid, 'web', { ...meta, remember: keep }), isHttps(c.req), keep) });
});
// Alla andra inloggningar i kontot (och dess profiler) med deras media- och bildtoken – den egna enhetens token
// (t.ex. en pågående Chromecast) får vara kvar (auth.js endSessions)
const OTHERS = 'user_id IN (SELECT id FROM users WHERE id=?1 OR parent_id=?1) AND rowid != ?2 AND (parent IS NULL OR parent != ?2)';
route('POST', '/api/logout', user, (c) => {
  endSessions('rowid=?', [c.user.sid], { except: c.res });
  send(c.res, 200, { ok: true }, { 'Set-Cookie': clearCookies() });
});
// Bildtoken för appar (bilder laddas via URL och kan inte skicka Authorization-header)
route('POST', '/api/media-token', user, (c) => send(c.res, 200, { token: createSession(c.user.id, 'img', { from: c.user }), ttl: 7 * 86400 }));

// Kalenderlänken behålls: den visar bara kalendern och kan inte logga in (docs/sakerhet.md)
const revokeAppPasswords = (u) => { const root = u.parent_id || u.id; revokeSubsonicHousehold(root); revokeOpdsHousehold(root); };
// Ändringar som kräver lösenordet (nytt lösenord, tvåstegsverifiering, passkeys): spärren per IP-adress OCH per konto
// (utom hemma, som vid inloggning) – annars kunde någon med en stulen session gissa lösenordet från många adresser
const meBlocked = pwBlocked;
/** Tvåstegskoden med skydd mot återanvändning (samma kod två gånger inom 30 s) – sparar använd tidsstegning */
function useTotp(u, code) {
  const step = verifyTotp(u.totp_secret, code, u.totp_last || 0);
  if (step > 0) run('UPDATE users SET totp_last=? WHERE id=?', step, u.id);
  return step > 0;
}
route('POST', '/api/me/password', user, async (c) => {
  const { current, password } = await readJson(c.req);
  const u = get('SELECT pass,name FROM users WHERE id=?', c.user.id);
  if (meBlocked(c, u.name)) return fail(c.res, 429, 'För många försök. Vänta en stund');
  if (!await checkPw(strNum(current), u.pass)) { noteFail(rateIp(c.req), u.name); return fail(c.res, 400, 'Nuvarande lösenord stämmer inte'); }
  const weak = weakPassword(password, u.name); if (weak) return fail(c.res, 400, weak);
  run('UPDATE users SET pass=?, pw_changed=? WHERE id=?', await hashPw(strNum(password)), now(), c.user.id);
  // Logga ut alla andra enheter
  // alla andra, även media/bildtoken och profilernas sessioner (en profil kan byta tillbaka till kontot)
  endSessions(OTHERS, [c.user.id, c.user.sid]);
  // Lösenord för musik- och läsappar (hushållets) återkallas också – nytt lösenord betyder ofta att det gamla läckt
  revokeAppPasswords(c.user);
  audit('password_changed', ctx(c));
  send(c.res, 200, { ok: true });
});

// Tvåstegsverifiering
route('GET', '/api/me/2fa', user, (c) => {
  const u = get('SELECT totp_enabled, recovery FROM users WHERE id=?', c.user.id);
  let left = 0; try { left = JSON.parse(u.recovery || '[]').length; } catch {}
  send(c.res, 200, { enabled: !!u.totp_enabled, recoveryLeft: left, required: require2faRemote() });
});
route('POST', '/api/me/2fa/setup', user, (c) => {
  const secret = newTotpSecret();
  run('UPDATE users SET totp_pending=? WHERE id=?', secret, c.user.id);
  send(c.res, 200, { secret, uri: totpUri(secret, c.user.name) });
});
route('POST', '/api/me/2fa/enable', user, async (c) => {
  const { code, password, currentCode } = await readJson(c.req);
  const ip = clientIp(c.req), rip = rateIp(c.req);
  const u = get('SELECT * FROM users WHERE id=?', c.user.id);
  if (meBlocked(c, u.name)) return fail(c.res, 429, 'För många försök. Vänta en stund');
  if (!u.totp_pending) return fail(c.res, 400, 'Starta inställningen först');
  // Kräv lösenord – annars kan någon med en stulen session byta ut din tvåstegsverifiering
  if (!await checkPw(strNum(password), u.pass)) { noteFail(rip, u.name); return fail(c.res, 400, 'Fel lösenord'); }
  if (u.totp_enabled && !useTotp(u, currentCode)) { noteFail(rip, u.name); return fail(c.res, 400, 'Ange en kod från din nuvarande autentiseringsapp'); }
  const step = verifyTotp(u.totp_pending, code, 0);
  if (step < 0) return fail(c.res, 400, 'Koden stämmer inte. Kontrollera att klockan i telefonen går rätt');
  const rc = newRecoveryCodes();
  run('UPDATE users SET totp_secret=totp_pending, totp_pending=NULL, totp_enabled=1, totp_last=?, recovery=? WHERE id=?', step, JSON.stringify(rc.hashes), c.user.id);
  endSessions(OTHERS, [c.user.id, c.user.sid]);
  // Lösenord för musik- och läsappar (hushållets) återkallas också – nytt lösenord betyder ofta att det gamla läckt
  revokeAppPasswords(c.user);
  audit('2fa_enabled', ctx(c));
  send(c.res, 200, { ok: true, recoveryCodes: rc.codes });
});
route('POST', '/api/me/2fa/disable', user, async (c) => {
  const { password, code } = await readJson(c.req);
  const ip = clientIp(c.req), rip = rateIp(c.req);
  const u = get('SELECT * FROM users WHERE id=?', c.user.id);
  if (meBlocked(c, u.name)) return fail(c.res, 429, 'För många försök. Vänta en stund');
  if (!await checkPw(strNum(password), u.pass)) { noteFail(rip, u.name); return fail(c.res, 400, 'Fel lösenord'); }
  if (u.totp_enabled && !useTotp(u, code) && !useRecoveryCode(u, code)) { noteFail(rip, u.name); return fail(c.res, 400, 'Fel kod'); }
  run('UPDATE users SET totp_enabled=0, totp_secret=NULL, totp_pending=NULL, recovery=NULL WHERE id=?', c.user.id);
  audit('2fa_disabled', ctx(c));
  send(c.res, 200, { ok: true });
});
route('POST', '/api/me/2fa/recovery', user, async (c) => {
  const { password, code } = await readJson(c.req);
  const u = get('SELECT * FROM users WHERE id=?', c.user.id);
  if (!u.totp_enabled) return fail(c.res, 400, 'Tvåstegsverifiering är inte aktiverad');
  if (meBlocked(c, u.name)) return fail(c.res, 429, 'För många försök. Vänta en stund');
  if (!await checkPw(strNum(password), u.pass)) { noteFail(rateIp(c.req), u.name); return fail(c.res, 400, 'Fel lösenord'); }
  // Koden krävs som när tvåstegsverifieringen stängs av, annars räckte lösenordet för att skapa koder och stänga av den
  if (!useTotp(u, code) && !useRecoveryCode(u, code)) { noteFail(rateIp(c.req), u.name); return fail(c.res, 400, code ? 'Fel kod' : 'Ange koden från din autentiseringsapp'); }
  const rc = newRecoveryCodes();
  run('UPDATE users SET recovery=? WHERE id=?', JSON.stringify(rc.hashes), u.id);
  audit('2fa_recovery_regenerated', ctx(c));
  send(c.res, 200, { recoveryCodes: rc.codes });
});

// Inloggade enheter
route('GET', '/api/me/sessions', user, (c) => send(c.res, 200, listSessions(c.user.id, c.user.tokenHash)));
route('DELETE', '/api/me/sessions/:sid', user, (c) => {
  // Enhetens media- och bildtoken och pågående strömmar följer med (andra enheter påverkas inte)
  // Ingen sådan inloggning på kontot (redan utloggad, eller någon annans): 404 och ingen rad i granskningsloggen
  if (!endSessions('rowid=? AND user_id=?', [+c.p.sid, c.user.id], { except: c.res })) return fail(c.res, 404, 'Inloggningen finns inte längre');
  audit('session_revoked', ctx(c));
  send(c.res, 200, { ok: true });
});
route('POST', '/api/me/sessions/revoke-others', user, (c) => {
  endSessions(OTHERS, [c.user.id, c.user.sid]);
  // Lösenord för musik- och läsappar (hushållets) återkallas också – nytt lösenord betyder ofta att det gamla läckt
  revokeAppPasswords(c.user);
  audit('sessions_revoked_all', ctx(c));
  send(c.res, 200, { ok: true });
});

// ---------- Passkeys (WebAuthn) ----------
const hostOf = (req) => (isPrivate(req.socket.remoteAddress) && req.headers['x-forwarded-host']) || req.headers.host;
const rpFor = (req) => pk.rpOf(String(hostOf(req) || '').split(',')[0].trim(), getSetting('public_url', process.env.PUBLIC_URL || '') || null);
route('GET', '/api/me/passkeys', user, (c) => send(c.res, 200, pk.list(c.user.id)));
route('POST', '/api/me/passkeys/options', user, async (c) => {
  if (c.user.parent_id) return fail(c.res, 400, 'Passkeys läggs till på huvudkontot');
  const { password, code } = await readJson(c.req);
  const ip = clientIp(c.req), rip = rateIp(c.req);
  const u = get('SELECT id, name, pass, totp_enabled, totp_secret, totp_last FROM users WHERE id=?', c.user.id);
  if (meBlocked(c, u.name)) return fail(c.res, 429, 'För många försök. Vänta en stund');
  if (!await checkPw(strNum(password), u.pass)) { noteFail(rip, u.name); return fail(c.res, 401, 'Fel lösenord'); }
  // En passkey loggar in utan tvåstegskod – kräv koden när den läggs till, annars kringgår en stulen session 2FA
  if (u.totp_enabled && !useTotp(u, code)) { noteFail(rip, u.name); return send(c.res, 401, { error: 'Ange koden från din autentiseringsapp', need2fa: true }); }
  send(c.res, 200, pk.registrationOptions(c.user, rpFor(c.req)));
});
route('POST', '/api/me/passkeys', user, async (c) => {
  const b = await readJson(c.req, 64 * 1024);
  try { pk.verifyRegistration(c.user, b, rpFor(c.req)); }
  catch (e) { audit('passkey_add_fail', { ...ctx(c), detail: e.message }); return fail(c.res, 400, e.message); }
  audit('passkey_added', { ...ctx(c), detail: String(b.name || '').slice(0, 60) });
  send(c.res, 200, { ok: true });
});
route('DELETE', '/api/me/passkeys/:kid', user, (c) => {
  const r = pk.remove(c.user.id, c.p.kid);
  if (r.changes) audit('passkey_removed', ctx(c));
  send(c.res, 200, { ok: true });
});
const pkRate = new Map(); // ip → { n, t }
setInterval(() => pkRate.clear(), 60e3).unref();
route('POST', '/api/passkey/options', pub, (c) => {
  // Räkna per /64 för IPv6; en full tabell rensas i stället för att neka alla
  const rip = rateIp(c.req), k = ipKey(clientIp(c.req));
  if (!pkRate.has(k) && pkRate.size >= 10000) pkRate.clear();
  const r = pkRate.get(k) || { n: 0 };
  if (++r.n > 30) return fail(c.res, 429, 'För många försök. Vänta en stund och försök igen');
  pkRate.set(k, r);
  if (ipBlocked(rip)) return fail(c.res, 429, 'För många försök. Vänta en stund och försök igen');
  send(c.res, 200, pk.loginOptions(rpFor(c.req)));
});
route('POST', '/api/passkey/login', pub, async (c) => {
  const ip = clientIp(c.req), rip = rateIp(c.req);
  if (ipBlocked(rip)) return fail(c.res, 429, 'För många försök. Vänta en stund och försök igen');
  const b = await readJson(c.req, 64 * 1024);
  let uid;
  try { uid = pk.verifyLogin(b, rpFor(c.req)); }
  catch (e) { noteFail(rip); audit('login_fail', { ip, detail: 'passkey: ' + e.message }); return fail(c.res, 401, e.message); }
  const u = get('SELECT * FROM users WHERE id=?', uid);
  if (!u || u.parent_id) return fail(c.res, 401, 'Okänd passkey');
  if (!isTrusted(c.req) && !u.remote_allowed) { audit('login_denied', { ip, user: u, detail: 'fjärråtkomst ej tillåten' }); return fail(c.res, 403, 'Ditt konto får bara användas på hemnätverket'); }
  clearFails(u.name);
  audit('login_ok', { ip, user: u, detail: (b.app ? 'app' : 'webb') + ', passkey' });
  const meta = { ua: c.req.headers['user-agent'], ip };
  if (b.app) return send(c.res, 200, { ok: true, token: createSession(u.id, 'app', meta), user: { id: u.id, name: u.name, is_admin: u.is_admin } });
  const keep = b.remember !== false;
  send(c.res, 200, { ok: true }, { 'Set-Cookie': cookieHeader(createSession(u.id, 'web', { ...meta, remember: keep }), isHttps(c.req), keep) });
});
// ---------- Snabbinloggning med kod (TV-enheter, som Jellyfins Quick Connect) ----------
// 1. Enheten: POST /api/quickconnect → { secret, code }. Koden visas på TV:n, nyckeln behåller enheten.
// 2. Inloggad användare: POST /api/quickconnect/approve { code } visar enhet och IP, { code, confirm: true } godkänner
//    för den aktuella profilen (barnprofil → barnprofilens åldersgräns).
// 3. Enheten pollar GET /api/quickconnect/:secret tills status är approved (token eller kaka, exakt en gång) eller expired.
// Samma regler som /api/login: konton utan fjärråtkomst och krav på tvåstegsverifiering utifrån gäller även här.
const qcRate = new Map(); // ip → antal nya begäranden de senaste 10 minuterna
const qcFails = new Map(); // användar-id → tider för felaktiga koder
setInterval(() => qcRate.clear(), 600e3).unref();
const QC_OFF = 'Inloggning med kod är avstängd på servern';
/** Varför kontot inte får loggas in på enheten (samma regler som inloggning och routern), annars null. */
function qcDenied(u, trusted) {
  if (trusted) return null;
  if (!u.remote_allowed) return 'Ditt konto får bara användas på hemnätverket';
  // Samma 2FA-regel som routern (has2fa: TOTP, huvudkontots TOTP, passkey eller leverantör som sköter 2FA)
  if (require2faRemote() && !has2fa(u)) return 'Tvåstegsverifiering krävs för inloggning utanför hemmet. Aktivera den under Mitt konto från hemnätet.';
  return null;
}
const qcInfo = (r) => ({ name: r.name, device: r.device, ip: r.ip, created: r.created, expires: r.expires });
route('POST', '/api/quickconnect', pub, async (c) => {
  if (!quickConnectOn()) return fail(c.res, 403, QC_OFF);
  // Gissningsspärren räknar på avsändaren (rip); takten för nya koder per klient, så att ett hushåll bakom en proxy inte delar den
  const ip = clientIp(c.req), rip = rateIp(c.req), k = ipKey(ip);
  if (ipBlocked(rip)) return fail(c.res, 429, 'För många försök. Vänta en stund och försök igen');
  if (!qcRate.has(k) && qcRate.size >= 10000) qcRate.clear();
  const n = (qcRate.get(k) || 0) + 1;
  if (n > 20) return fail(c.res, 429, 'För många försök. Vänta en stund och försök igen');
  qcRate.set(k, n);
  const b = await readJson(c.req);
  const r = qcCreate({ ip, trusted: isTrusted(c.req), name: b.name, device: b.device, app: !!b.app, remember: b.remember });
  if (!r) return fail(c.res, 503, 'Servern är upptagen. Försök igen om en stund');
  send(c.res, 200, { ...r, ttl: QC_TTL, interval: 3 });
});
route('POST', '/api/quickconnect/approve', user, async (c) => {
  if (!quickConnectOn()) return fail(c.res, 403, QC_OFF);
  const ip = clientIp(c.req), rip = rateIp(c.req);
  const tooMany = () => fail(c.res, 429, 'För många felaktiga koder. Vänta en stund och försök igen');
  if (ipBlocked(rip)) return tooMany();
  const fails = (qcFails.get(c.user.id) || []).filter(t => Date.now() - t < 600e3);
  if (fails.length >= 5) return tooMany();
  const { code, confirm } = await readJson(c.req);
  const r = qcFindCode(code);
  if (!r) {
    // Felaktiga koder räknas både per användare och per IP (skydd mot att gissa sex siffror)
    qcFails.set(c.user.id, [...fails, Date.now()]); noteFail(rip);
    audit('quickconnect_fail', { ...ctx(c), detail: 'fel eller utgången kod' });
    return fail(c.res, 404, 'Koden finns inte eller har gått ut. Kontrollera siffrorna på TV:n');
  }
  const u = get('SELECT * FROM users WHERE id=?', c.user.id);
  const denied = qcDenied(u, r.trusted);
  if (denied) { audit('quickconnect_denied', { ...ctx(c), detail: `${r.name || 'okänd enhet'} från ${r.ip}: ${denied}` }); return fail(c.res, 403, denied); }
  if (confirm !== true) return send(c.res, 200, { ok: true, approved: false, ...qcInfo(r), profile: u.name });
  qcApprove(r, u.id, ip, c.user.sid);
  qcFails.delete(c.user.id);
  audit('quickconnect_approved', { ...ctx(c), detail: `${r.name || 'okänd enhet'}${r.device ? ' (' + r.device + ')' : ''} från ${r.ip}` });
  send(c.res, 200, { ok: true, approved: true, ...qcInfo(r), profile: u.name });
});
route('GET', '/api/quickconnect/:secret', pub, (c) => {
  if (!quickConnectOn()) return fail(c.res, 403, QC_OFF);
  const r = qcFind(c.p.secret);
  if (!r) return send(c.res, 200, { status: 'expired' });
  // Kakan för webben sätts bara för ett anrop från sidan själv (inte via en länk eller bild från en annan webbplats)
  if (!r.app) {
    const site = c.req.headers['sec-fetch-site'];
    if (c.req.headers['x-requested-with'] !== 'BraXhnTV' || (site && site !== 'same-origin')) return fail(c.res, 403, 'Förfrågan från annan webbplats nekades');
  }
  if (!r.userId) return send(c.res, 200, { status: 'pending', expires: r.expires });
  const ip = clientIp(c.req);
  const u = get('SELECT * FROM users WHERE id=?', r.userId);
  if (!u) { qcRemove(r); return send(c.res, 200, { status: 'expired' }); }
  // Enheten får inte ha bytt till ett nät utanför hemmet sedan begäran skapades
  const denied = qcDenied(u, r.trusted && isTrusted(c.req));
  if (denied) { qcRemove(r); audit('login_denied', { ip, user: u, detail: 'kod: ' + denied }); return fail(c.res, 403, denied); }
  qcRemove(r); // token lämnas ut exakt en gång
  audit('login_ok', { ip, user: u, detail: (r.app ? 'app' : 'webb') + ', kod' + (r.name ? ' – ' + r.name : '') });
  const meta = { ua: c.req.headers['user-agent'], ip };
  const out = { status: 'approved', ok: true };
  if (r.app) return send(c.res, 200, { ...out, token: createSession(u.id, 'app', meta), user: { id: u.id, name: u.name, is_admin: u.is_admin } });
  send(c.res, 200, out, { 'Set-Cookie': cookieHeader(createSession(u.id, 'web', { ...meta, remember: r.remember }), isHttps(c.req), r.remember) });
});

// ---------- Profiler (hushåll) ----------
// familyFilter = profilens val ('' = standard), familyMode = läget som gäller (familyfilter.js)
const profileOut = (p, rootId) => ({ id: p.id, name: p.name, owner: p.id === rootId, kid: p.max_age != null, maxAge: p.max_age, hasPin: !!p.pin, color: p.color || null,
  familyFilter: family.settingOf(p), familyMode: family.modeFor(p) });
route('GET', '/api/profiles', user, (c) => {
  const me = get('SELECT * FROM users WHERE id=?', c.user.id), root = householdRoot(me);
  const list = all('SELECT * FROM users WHERE id=? OR parent_id=? ORDER BY parent_id IS NOT NULL, name', root, root);
  send(c.res, 200, { current: c.user.id, profiles: list.map(p => profileOut(p, root)) });
});
route('POST', '/api/profiles', user, async (c) => {
  const me = get('SELECT * FROM users WHERE id=?', c.user.id), root = householdRoot(me);
  if (!canManage(c, root)) return fail(c.res, 403, 'Bara huvudkontot kan skapa profiler');
  const { name, maxAge, pin, color } = await readJson(c.req);
  const nm = str(name).trim().slice(0, 40);
  if (!nm) return fail(c.res, 400, 'Namn krävs');
  if (pin != null && pin !== '' && !/^\d{4,8}$/.test(strNum(pin))) return fail(c.res, 400, 'PIN ska vara 4–8 siffror');
  if (all('SELECT id FROM users WHERE parent_id=?', root).length >= 10) return fail(c.res, 400, 'Max 10 profiler per hushåll');
  const pass = await hashPw(crypto.randomBytes(24).toString('hex')); // profiler loggar aldrig in med lösenord
  try {
    run('INSERT INTO users(name,pass,is_admin,created,parent_id,pin,max_age,color,remote_allowed) VALUES(?,?,0,?,?,?,?,?,?)', nm, pass, now(), root,
      pin ? await hashPw(strNum(pin)) : null, maxAge === '' || maxAge == null ? null : Math.max(0, Math.min(18, parseInt(maxAge) || 0)), color ? String(color).slice(0, 20) : null,
      get('SELECT remote_allowed FROM users WHERE id=?', root).remote_allowed);
  } catch { return fail(c.res, 409, 'Namnet är upptaget'); }
  audit('profile_created', { ...ctx(c), detail: nm + (maxAge != null && maxAge !== '' ? ` (max ${maxAge} år)` : '') });
  send(c.res, 200, { ok: true });
});
route('PUT', '/api/profiles/:pid', user, async (c) => {
  const me = get('SELECT * FROM users WHERE id=?', c.user.id), root = householdRoot(me);
  const p = get('SELECT * FROM users WHERE id=?', +c.p.pid);
  if (!p || (p.id !== root && p.parent_id !== root)) return fail(c.res, 404, 'Finns inte');
  if (!canManage(c, root)) return fail(c.res, 403, 'Bara huvudkontot kan ändra profiler');
  const { name, maxAge, pin, color, familyFilter } = await readJson(c.req);
  if (familyFilter !== undefined && familyFilter !== null && familyFilter !== '' && !family.MODES.includes(familyFilter)) return fail(c.res, 400, 'Ogiltigt läge för familjefiltret');
  if (name && p.id !== root) {
    const nm = str(name).trim().slice(0, 40);
    if (!nm) return fail(c.res, 400, 'Namn krävs');
    try { run('UPDATE users SET name=? WHERE id=?', nm, p.id); } catch { return fail(c.res, 409, 'Namnet är upptaget'); } }
  if (maxAge !== undefined && p.id !== root) run('UPDATE users SET max_age=? WHERE id=?', maxAge === '' || maxAge == null ? null : Math.max(0, Math.min(18, parseInt(maxAge) || 0)), p.id);
  if (pin !== undefined) {
    if (pin && !/^\d{4,8}$/.test(strNum(pin))) return fail(c.res, 400, 'PIN ska vara 4–8 siffror');
    run('UPDATE users SET pin=? WHERE id=?', pin ? await hashPw(strNum(pin)) : null, p.id);
  }
  if (color !== undefined) run('UPDATE users SET color=? WHERE id=?', color ? String(color).slice(0, 20) : null, p.id);
  if (familyFilter !== undefined) family.setMode(p.id, familyFilter || '');
  // Lägre åldersgräns: pågående strömmar av titlar över den nya gränsen stoppas direkt
  if (maxAge !== undefined && p.id !== root) recheckStreams([p.id]);
  audit('profile_updated', { ...ctx(c), detail: p.name });
  send(c.res, 200, { ok: true });
});
route('DELETE', '/api/profiles/:pid', user, (c) => {
  const me = get('SELECT * FROM users WHERE id=?', c.user.id), root = householdRoot(me);
  const p = get('SELECT * FROM users WHERE id=? AND parent_id=?', +c.p.pid, root);
  if (!p) return fail(c.res, 404, 'Finns inte');
  if (!canManage(c, root)) return fail(c.res, 403, 'Bara huvudkontot kan ta bort profiler');
  // Profilens inloggningar, token och pågående strömmar först (raderna skulle annars bara försvinna med ON DELETE CASCADE)
  endSessions('user_id=?', [p.id], { except: c.res });
  tx(() => { privacy.eraseTraces([p.id]); run('DELETE FROM users WHERE id=?', p.id); });
  audit('profile_deleted', { ...ctx(c), detail: `#${p.id}` });
  send(c.res, 200, { ok: true });
});
// Felaktig PIN (eller huvudkontots lösenord från en barnprofil) vid profilbyte, per målprofil: 5 fel → 5 min spärr,
// därefter dubbelt så länge (högst 24 h); räkningen börjar om efter en timme utan spärr och utan fel. Gäller även på hemnätet.
const switchFails = new Map(); // målprofilens id → { n, until, last }
const switchLocked = (id) => (switchFails.get(id)?.until || 0) > Date.now();
function switchFail(id) {
  const f = switchFails.get(id) || { n: 0, until: 0, last: 0 };
  if (Date.now() - Math.max(f.last, f.until) > 3600e3) f.n = 0; // en timme utan spärr och utan fel
  f.n++; f.last = Date.now();
  if (f.n >= 5) f.until = Date.now() + Math.min(24 * 3600e3, 5 * 60e3 * 2 ** (f.n - 5));
  switchFails.set(id, f);
}
route('POST', '/api/profiles/switch', user, async (c) => {
  // Adresspärren räknar per klient: profilen har en egen spärr (switchFail) som gäller även hemma, och räknat på
  // proxyns adress skulle ett barn som gissar PIN låsa ute hela hushållet
  const ip = clientIp(c.req), rip = ip;
  if (ipBlocked(rip)) return fail(c.res, 429, 'För många försök. Vänta en stund');
  const me = get('SELECT * FROM users WHERE id=?', c.user.id), root = householdRoot(me);
  const { id, pin, password, verify } = await readJson(c.req);
  const t = get('SELECT * FROM users WHERE id=?', +id);
  if (!t || (t.id !== root && t.parent_id !== root)) return fail(c.res, 404, 'Profilen finns inte');
  // verify: samma profil igen men med PIN-kontroll (Apple TV frågar Vem tittar? varje gång appen öppnas)
  if (t.id !== me.id || (verify === true && t.pin)) {
    if (userLocked(t.name) && !isTrusted(c.req)) { noteFail(rip); return fail(c.res, 429, 'För många försök. Vänta en stund'); }
    // Egen spärr per målprofil som gäller även på hemnätet: där är det en familjemedlem som gissar (fyrsiffrig PIN),
    // och kontospärren ovan gäller bara utifrån. Egen tabell (inte kontospärrens namn), så att ingen kan spärra
    // profilbytet genom att logga in fel med ett påhittat användarnamn.
    // Till en administratör från en profil som inte är det krävs alltid PIN eller huvudkontots lösenord: annars blev
    // varje vuxen profil i hushållet administratör med ett klick
    const needs = !!t.pin || (me.max_age != null && (t.max_age == null || t.max_age > me.max_age)) || (!!t.is_admin && !me.is_admin);
    if (needs && switchLocked(t.id)) { audit('profile_pin_fail', { ip, user: t, detail: 'spärrad efter för många fel' }); return fail(c.res, 429, 'För många felaktiga försök. Vänta en stund'); }
    if (t.pin) {
      // Utan PIN (appen frågar först) räknas inte som ett fel
      if (!pin) return send(c.res, 401, { error: 'Fel PIN', needPin: true });
      if (!await checkPw(strNum(pin), t.pin)) { noteFail(rip); switchFail(t.id); audit('profile_pin_fail', { ip, user: t }); return send(c.res, 401, { error: 'Fel PIN', needPin: true }); }
    } else if (needs) {
      // Från en barnprofil till en profil med högre åldersgräns, eller till en administratör, utan PIN: kräv huvudkontots lösenord
      const r = get('SELECT * FROM users WHERE id=?', root);
      if (!password) return send(c.res, 401, { error: 'Ange huvudkontots lösenord', needPassword: true });
      if (!await checkPw(strNum(password), r.pass)) { noteFail(rip, isTrusted(c.req) ? null : r.name); switchFail(t.id); return send(c.res, 401, { error: 'Ange huvudkontots lösenord', needPassword: true }); }
    }
    if (needs) switchFails.delete(t.id);
  }
  const meta = { ua: c.req.headers['user-agent'], ip };
  // Förra profilens media- och bildtoken på enheten följer med (en barnprofil ärver dem inte)
  endSessions('rowid=?', [c.user.sid], { except: c.res });
  audit('profile_switched', { ip, user: t, detail: `från ${me.name}` });
  if (c.user.kind === 'app') return send(c.res, 200, { ok: true, token: createSession(t.id, 'app', meta), user: { id: t.id, name: t.name, is_admin: t.is_admin } });
  // Profilbyte behåller valet "Håll mig inloggad" från inloggningen
  const keep = c.user.remember !== 0;
  send(c.res, 200, { ok: true }, { 'Set-Cookie': cookieHeader(createSession(t.id, 'web', { ...meta, remember: keep }), isHttps(c.req), keep) });
});
