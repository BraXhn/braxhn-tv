// E-post (valfritt, server/email.js): Administration → E-post, Mitt konto → E-post, "Glömt lösenordet?" på
// inloggningssidan, bekräftelse av adress och avregistrering (List-Unsubscribe). Utan e-post ändrar inget här hur
// servern fungerar: inloggningssidan visar ingen länk (status.passwordReset) och Mitt konto bara adressfältet.
//
// Lösenordsåterställningen (POST /api/password/forgot och /api/password/reset):
//   - Samma svar oavsett om kontot eller adressen finns (ingen kontolista) – mejlet skickas från kön efteråt, så
//     svarstiden avslöjar inte heller något.
//   - Bara huvudkonton med bekräftad adress (profiler och barnprofiler utan eget lösenord berörs inte), inte konton som
//     bara får logga in via enkel inloggning.
//   - Gränser: FORGOT_IP förfrågningar per IP-adress och 15 minuter (429), FORGOT_ACCOUNT mejl per konto och timme (därefter
//     tyst – samma svar). Gissade länkar räknas som felaktiga inloggningar (ipBlocked/noteFail).
//   - Länken: 32 slumpade byte, bara SHA-256 i databasen, gäller RESET_TTL (30 min) och bara en gång (förbrukas i samma
//     transaktion som lösenordet byts). En ny begäran gör den förra länken ogiltig.
//   - Tvåstegsverifiering på: koden (eller en reservkod) krävs också – e-posten ensam räcker inte.
//   - Efter bytet loggas alla inloggningar i hushållet ut (endSessions), lösenord för musik- och läsappar återkallas,
//     raden password_reset skrivs i säkerhetsloggen och kontot får ett mejl om att lösenordet ändrats.
import { get, all, run, now, tx } from '../db.js';
import { send, fail, readJson, clientIp, rateIp, str, strNum } from '../util.js';
import { weakPassword, hashPw, checkPw, audit, auditHooks, ipBlocked, ipKey, noteFail, userLocked, clearFails, endSessions, verifyTotp, useRecoveryCode } from '../auth.js';
import * as email from '../email.js';
import * as mailin from '../mailin.js';
import * as sso from '../sso.js';
import { revokeHousehold as revokeSubsonic } from '../subsonic.js';
import { revokeHousehold as revokeOpds } from '../opds.js';
import { normAddress, validAddress } from '../mail/mime.js';
import { reqLang } from '../i18n.js';
import { route, pub, user, admin, isTrusted } from '../http/router.js';
import { ctx } from '../http/context.js';

// Kontohändelser (nytt lösenord, inloggning utanför hemmet …) till kontots egen adress
auditHooks.push(email.onAudit);

export const FORGOT_IP = 5, FORGOT_ACCOUNT = 3, VERIFY_HOUR = 5;
const WINDOW = 15 * 60e3;
const ipReq = new Map(), acctReq = new Map(), verifyReq = new Map();
const hits = (map, k, win) => { const t = Date.now(), a = (map.get(k) || []).filter(x => t - x < win); map.set(k, a); return a; };
setInterval(() => { for (const m of [ipReq, acctReq, verifyReq]) for (const [k, v] of m) if (!v.some(x => Date.now() - x < 3600e3)) m.delete(k); }, 600e3).unref();
export const _resetLimits = () => { ipReq.clear(); acctReq.clear(); verifyReq.clear(); };

const FORGOT_OK = 'Om det finns ett konto med en bekräftad e-postadress skickas ett mejl med en länk inom några minuter. Titta i inkorgen och i skräpposten.';
const LINK_GONE = 'Länken är ogiltig, redan använd eller har gått ut. Be om en ny under Glömt lösenordet?';
/** Får kontot byta lösenord med en länk från e-post? */
const resettable = (u) => !!u && u.parent_id == null && !!u.email && !!u.email_verified && !(sso.localLogin() === 'admin' && !u.is_admin);
const HOUSEHOLD = 'user_id IN (SELECT id FROM users WHERE id=?1 OR parent_id=?1)';

// ---------- Glömt lösenordet? ----------
route('POST', '/api/password/forgot', pub, async (c) => {
  if (!email.kindOn('reset')) return fail(c.res, 400, 'Återställning med e-post är inte påslagen på den här servern. Be administratören om ett nytt lösenord');
  const rip = rateIp(c.req), ip = clientIp(c.req);
  if (ipBlocked(rip) || hits(ipReq, ipKey(rip), WINDOW).length >= FORGOT_IP) return fail(c.res, 429, 'För många försök. Vänta en stund och försök igen');
  ipReq.get(ipKey(rip)).push(Date.now());
  const b = await readJson(c.req);
  const login = str(b.login).trim().slice(0, 254);
  if (!login) return fail(c.res, 400, 'Skriv ditt användarnamn eller din e-postadress');
  const rows = validAddress(normAddress(login))
    ? all('SELECT * FROM users WHERE parent_id IS NULL AND email_verified=1 AND lower(email)=? LIMIT 5', normAddress(login))
    : all('SELECT * FROM users WHERE parent_id IS NULL AND name=? COLLATE NOCASE LIMIT 1', login);
  for (const u of rows) {
    if (!resettable(u)) continue;
    const a = hits(acctReq, u.id, 3600e3);
    if (a.length >= FORGOT_ACCOUNT) continue;
    a.push(Date.now());
    const token = email.createToken('reset', u.id, u.email, email.RESET_TTL);
    email.sendReset(u, token, u.lang === 'en' ? 'en' : reqLang(c.req)).catch(e => console.warn('[e-post] återställning:', e.message));
    audit('password_reset_requested', { user: u, ip });
  }
  send(c.res, 200, { ok: true, message: FORGOT_OK });
});
/** Länken från mejlet: gäller den? (webben visar då formuläret; need2fa = koden krävs också) */
route('POST', '/api/password/reset/check', pub, async (c) => {
  const rip = rateIp(c.req);
  if (ipBlocked(rip)) return fail(c.res, 429, 'För många försök. Vänta en stund och försök igen');
  const { token } = await readJson(c.req);
  const t = email.findToken('reset', token);
  const u = t && get('SELECT * FROM users WHERE id=?', t.user_id);
  if (!t || !resettable(u)) { noteFail(rip); return fail(c.res, 404, LINK_GONE); }
  send(c.res, 200, { valid: true, name: u.name, need2fa: !!u.totp_enabled, expires: t.expires });
});
route('POST', '/api/password/reset', pub, async (c) => {
  const rip = rateIp(c.req), ip = clientIp(c.req);
  if (ipBlocked(rip)) return fail(c.res, 429, 'För många försök. Vänta en stund och försök igen');
  const { token, password, code } = await readJson(c.req);
  const t = email.findToken('reset', token);
  let u = t && get('SELECT * FROM users WHERE id=?', t.user_id);
  if (!t || !resettable(u)) { noteFail(rip); audit('password_reset_invalid', { ip }); return fail(c.res, 404, LINK_GONE); }
  if (userLocked(u.name) && !isTrusted(c.req)) return fail(c.res, 429, 'För många försök. Vänta en stund och försök igen');
  const pw = strNum(password);
  const weak = weakPassword(pw, u.name); if (weak) return fail(c.res, 400, weak);
  if (u.totp_enabled) {
    if (!strNum(code).trim()) return send(c.res, 401, { error: 'Ange koden från din autentiseringsapp', need2fa: true });
    const step = verifyTotp(u.totp_secret, code, u.totp_last);
    if (step > 0) run('UPDATE users SET totp_last=? WHERE id=?', step, u.id);
    else if (useRecoveryCode(u, code)) audit('2fa_recovery_used', { ip, user: u });
    else { noteFail(rip, u.name); audit('login_fail', { ip, user: u, detail: 'fel tvåstegskod vid återställning' }); return send(c.res, 401, { error: 'Fel kod', need2fa: true }); }
  }
  const hash = await hashPw(pw);
  // Engångs: länken förbrukas i samma transaktion som lösenordet byts (två samtidiga försök – bara det första gäller)
  const ok = tx(() => {
    const fresh = email.findToken('reset', token);
    if (!fresh || !email.useToken(fresh)) return false;
    run('UPDATE users SET pass=?, pw_changed=? WHERE id=?', hash, now(), u.id);
    run("DELETE FROM email_tokens WHERE user_id=? AND kind='reset' AND used_at IS NULL", u.id);
    return true;
  });
  if (!ok) return fail(c.res, 404, LINK_GONE);
  // Alla inloggningar i hushållet, med media- och bildtoken och pågående strömmar, och lösenorden för musik- och läsappar
  endSessions(HOUSEHOLD, [u.id]);
  revokeSubsonic(u.id); revokeOpds(u.id);
  clearFails(u.name);
  audit('password_reset', { user: u, ip });
  email.accountEvent(u.id, 'reset').catch(() => {});
  send(c.res, 200, { ok: true });
});

// ---------- bekräfta e-postadress (länken i mejlet, även utloggad) ----------
route('POST', '/api/email/verify', pub, async (c) => {
  const rip = rateIp(c.req);
  if (ipBlocked(rip)) return fail(c.res, 429, 'För många försök. Vänta en stund och försök igen');
  const { token } = await readJson(c.req);
  const t = email.findToken('verify', token);
  const u = t && get('SELECT id, name, email, email_verified, email_pending, parent_id FROM users WHERE id=?', t.user_id);
  if (!t || !u || u.parent_id != null || !t.email || normAddress(u.email_pending) !== normAddress(t.email)) { noteFail(rip); return fail(c.res, 404, 'Länken är ogiltig, redan använd eller har gått ut. Lägg till adressen igen under Mitt konto'); }
  const old = u.email_verified ? u.email : null;
  const ok = tx(() => {
    if (!email.useToken(t)) return false;
    run('UPDATE users SET email=?, email_verified=1, email_pending=NULL WHERE id=?', normAddress(t.email), u.id);
    return true;
  });
  if (!ok) return fail(c.res, 404, 'Länken är ogiltig, redan använd eller har gått ut. Lägg till adressen igen under Mitt konto');
  audit('email_verified', { user: u, ip: clientIp(c.req) });
  // Den gamla adressen får veta att mejlen nu går någon annanstans
  if (old && normAddress(old) !== normAddress(t.email)) email.accountEvent(u.id, 'email_changed', { to: old, email: normAddress(t.email) }).catch(() => {});
  send(c.res, 200, { ok: true, email: normAddress(t.email) });
});

// ---------- avregistrering ----------
// GET (länken i rubriken List-Unsubscribe eller en klient som öppnar den) ändrar ingenting – den skickar till webbens sida,
// där man trycker på en knapp. POST är "ett klick" (RFC 8058, List-Unsubscribe-Post) och webbens knapp.
route('GET', '/api/email/unsubscribe/:token', pub, (c) => {
  if (!email.unsubParse(c.p.token)) return fail(c.res, 404, 'Länken är ogiltig');
  c.res.writeHead(303, { Location: `/#/login/unsub/${c.p.token}`, 'Cache-Control': 'no-store' }); c.res.end();
});
route('GET', '/api/email/optout/:token', pub, (c) => {
  const x = email.unsubParse(c.p.token);
  if (!x) return fail(c.res, 404, 'Länken är ogiltig');
  const on = x.kind === 'digest' ? x.prefs.digest !== 'off' : x.prefs[x.kind];
  send(c.res, 200, { kind: x.kind, name: x.name, subscribed: !!on }, { 'Cache-Control': 'no-store' });
});
route('POST', '/api/email/unsubscribe/:token', pub, (c) => {
  const kind = email.unsubscribe(c.p.token);
  if (!kind) return fail(c.res, 404, 'Länken är ogiltig');
  send(c.res, 200, { ok: true, kind });
});

// ---------- Mitt konto → E-post ----------
const meRow = (uid) => get('SELECT id, name, pass, pw_changed, email, email_verified, email_pending, email_prefs, parent_id, max_age FROM users WHERE id=?', uid);
function meView(c) {
  const u = meRow(c.user.id);
  const cf = email.cfg();
  return {
    available: email.configured(), account: u.parent_id == null,
    email: u.email_verified ? u.email : null, verified: !!(u.email && u.email_verified), pending: u.email_pending || null,
    prefs: email.prefsOf(u), kinds: [...cf.kinds].filter(k => k !== 'reset' && k !== 'invite'),
    passwordReset: email.kindOn('reset'), needPassword: sso.ownPassword(u), receive: cf.receive
  };
}
route('GET', '/api/me/email', user, (c) => send(c.res, 200, meView(c)));
route('PUT', '/api/me/email', user, async (c) => {
  const u = meRow(c.user.id);
  if (u.parent_id != null) return fail(c.res, 400, 'Profiler har ingen egen e-postadress. Lägg till den på huvudkontot');
  const b = await readJson(c.req);
  const addr = normAddress(str(b.email));
  if (!validAddress(addr)) return fail(c.res, 400, 'Skriv en e-postadress som namn@example.se');
  // Lösenordet krävs (adressen kan användas för att byta lösenord) – utom för konton som enkel inloggning skapat och som inte har
  // något eget lösenord. Att ett vanligt konto är kopplat räcker inte: då kunde en stulen session ta över det
  if (sso.ownPassword(u)) {
    const rip = rateIp(c.req);
    if (ipBlocked(rip) || (userLocked(u.name) && !isTrusted(c.req))) return fail(c.res, 429, 'För många försök. Vänta en stund');
    if (!await checkPw(strNum(b.password), u.pass)) { noteFail(rip, u.name); return fail(c.res, 400, 'Lösenordet stämmer inte'); }
  }
  if (u.email_verified && normAddress(u.email) === addr) { run('UPDATE users SET email_pending=NULL WHERE id=?', u.id); return send(c.res, 200, { ...meView(c), sent: false }); }
  run('UPDATE users SET email_pending=? WHERE id=?', addr, u.id);
  audit('email_added', { ...ctx(c), detail: email.maskAddr(addr) });
  let sent = false;
  if (email.configured()) {
    const v = hits(verifyReq, u.id, 3600e3);
    if (v.length >= VERIFY_HOUR) return fail(c.res, 429, 'Du har bett om många bekräftelser den senaste timmen. Vänta en stund');
    v.push(Date.now());
    await email.sendVerify(u.id, addr, reqLang(c.req));
    sent = true;
  }
  send(c.res, 200, { ...meView(c), sent });
});
route('POST', '/api/me/email/resend', user, async (c) => {
  const u = meRow(c.user.id);
  if (!u.email_pending) return fail(c.res, 400, 'Det finns ingen adress som väntar på bekräftelse');
  if (!email.configured()) return fail(c.res, 400, 'E-post är inte påslaget på servern ännu. Be administratören');
  const v = hits(verifyReq, u.id, 3600e3);
  if (v.length >= VERIFY_HOUR) return fail(c.res, 429, 'Du har bett om många bekräftelser den senaste timmen. Vänta en stund');
  v.push(Date.now());
  await email.sendVerify(u.id, u.email_pending, reqLang(c.req));
  send(c.res, 200, { ...meView(c), sent: true });
});
route('DELETE', '/api/me/email', user, (c) => {
  const u = meRow(c.user.id);
  if (u.parent_id != null) return fail(c.res, 400, 'Profiler har ingen egen e-postadress');
  run('UPDATE users SET email=NULL, email_verified=0, email_pending=NULL WHERE id=?', u.id);
  run("DELETE FROM email_tokens WHERE user_id=?", u.id);
  audit('email_removed', ctx(c));
  send(c.res, 200, meView(c));
});
route('PUT', '/api/me/email/prefs', user, async (c) => {
  const u = meRow(c.user.id);
  if (u.parent_id != null) return fail(c.res, 400, 'Profiler har ingen egen e-postadress. Välj på huvudkontot');
  const b = await readJson(c.req);
  const p = email.prefsOf(u);
  for (const k of ['support', 'requests', 'account']) if (typeof b[k] === 'boolean') p[k] = b[k];
  if (b.digest !== undefined) { if (!email.DIGEST.includes(b.digest)) return fail(c.res, 400, 'Välj aldrig, varje dag eller varje vecka'); p.digest = b.digest; }
  run('UPDATE users SET email_prefs=? WHERE id=?', JSON.stringify(p), u.id);
  send(c.res, 200, meView(c));
});

// ---------- Administration → E-post ----------
const adminView = () => ({ ...email.adminView(), receiving: { ...mailin.stats } });
route('GET', '/api/admin/email', admin, (c) => send(c.res, 200, adminView()));
route('PUT', '/api/admin/email', admin, async (c) => {
  const b = await readJson(c.req);
  try { email.save(b); } catch (e) { return fail(c.res, e.status || 400, e.message); }
  audit('settings_changed', { ...ctx(c), detail: 'e-post' });
  send(c.res, 200, adminView());
});
route('POST', '/api/admin/email/test', admin, async (c) => {
  const b = await readJson(c.req);
  const own = get('SELECT email, email_verified FROM users WHERE id=?', c.user.id);
  const to = normAddress(str(b.to)) || (own?.email_verified ? own.email : '');
  try { send(c.res, 200, { ...(await email.testSend(to, reqLang(c.req))), to, view: adminView() }); }
  catch (e) { fail(c.res, e.status || 502, e.message); }
});
route('POST', '/api/admin/email/retry', admin, async (c) => {
  run('UPDATE email_queue SET next_try=?', now());
  await email.flush();
  send(c.res, 200, adminView());
});
route('DELETE', '/api/admin/email/queue', admin, (c) => {
  const n = Number(run('DELETE FROM email_queue').changes);
  audit('settings_changed', { ...ctx(c), detail: `e-post: kön tömd (${n})` });
  send(c.res, 200, adminView());
});
route('POST', '/api/admin/email/poll', admin, async (c) => {
  try { const r = await mailin.pollOnce(); mailin.stats.lastPoll = Date.now(); mailin.stats.lastError = ''; send(c.res, 200, { ...r, view: adminView() }); }
  catch (e) { mailin.stats.lastError = String(e.message).slice(0, 300); fail(c.res, 502, e.message); }
});
