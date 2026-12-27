// Push-notiser till iPhone- och iPad-appen (APNs) via BraXhn Relay.
//
// Apple godtar bara push från den som har appens APNs-nyckel, och den har bara reläets operatör (den som äger appen
// net.braxhn.tv i App Store). Servern skickar därför genom reläet som den är parad med (server/relay.js pushViaRelay,
// relay/server.js POST /_relay/push). Utan relä, eller med ett relä utan push-nyckel, görs ingenting: apparna visar
// då sina egna notiser när de hämtar (som förut).
//
// Enheterna (tabellen push_devices i db.js): appen skickar sin token efter inloggningen och vid varje start
// (POST /api/push/register). En token hör till en enda profil: loggar någon annan in på enheten flyttas den. Den tas
// bort när inloggningen som registrerade den avslutas (utloggning, profilbyte, borttagen enhet, nytt lösenord –
// allt går genom endSessions i auth.js), när appen ber om det (DELETE /api/push/register) och när reläet rapporterar
// den som ogiltig (appen avinstallerad, notiser avstängda för gott).
//
// pushToUser(uid, { title, body, data, collapseId, threadId }) är det enda andra moduler behöver: title och body kan
// vara msg() (i18n.js) och översätts till varje enhets språk. Skicka aldrig innehåll som bara hör hemma på servern
// (ärendets text, titlar ur biblioteket): notisen går via reläet och Apple.
import { all, get, run, now } from './db.js';
import { onSessionsEnded } from './auth.js';
import { paired, pushViaRelay, relayPush } from './relay.js';
import { resolve } from './i18n.js';

export const MAX_DEVICES = 10;         // enheter per profil (de som inte hörts av på längst tid tas bort)
export const STALE_DAYS = 120;         // en enhet som inte startat appen på så här länge glöms
const TOKEN = /^[0-9a-f]{64,200}$/;
const ENVS = ['production', 'sandbox'];
const PLATFORMS = ['ios', 'ipados'];
const err = (status, message) => Object.assign(new Error(message), { status });

/** Registrera enhetens token för den inloggade (en appinloggning). lang = enhetens språk (Accept-Language). */
export function register(user, b = {}, { lang = 'sv' } = {}) {
  if (user.kind !== 'app') throw err(403, 'Push-notiser kan bara tas emot i apparna');
  const token = String(b.token || '').trim().toLowerCase();
  if (!TOKEN.test(token)) throw err(400, 'Ogiltig token för push-notiser');
  const env = b.env === undefined ? 'production' : String(b.env);
  if (!ENVS.includes(env)) throw err(400, "env ska vara 'production' eller 'sandbox'");
  const platform = b.platform === undefined ? 'ios' : String(b.platform).toLowerCase();
  if (!PLATFORMS.includes(platform)) throw err(400, "platform ska vara 'ios' eller 'ipados'");
  // Appens version: fel form eller för lång sparas inte (kapas aldrig)
  const ver = String(b.appVersion ?? '');
  const appVersion = /^[\w.+-]{1,30}$/.test(ver) ? ver : null;
  const t = now();
  // Samma token hos en annan profil (någon annan loggade in på enheten): raden flyttas hit och räknas som ny
  run(`INSERT INTO push_devices(user_id,sid,token,env,platform,app_version,lang,created,last_seen) VALUES(?,?,?,?,?,?,?,?,?)
    ON CONFLICT(token) DO UPDATE SET created=CASE WHEN user_id=excluded.user_id THEN created ELSE excluded.created END,
      user_id=excluded.user_id, sid=excluded.sid, env=excluded.env, platform=excluded.platform, app_version=excluded.app_version,
      lang=excluded.lang, last_seen=excluded.last_seen`,
    user.id, user.sid ?? null, token, env, platform, appVersion, lang === 'en' ? 'en' : 'sv', t, t);
  // En inloggning har en enhet: en ny token från samma inloggning (iOS byter ibland) ersätter den gamla
  if (user.sid != null) run('DELETE FROM push_devices WHERE sid=? AND token<>?', user.sid, token);
  run(`DELETE FROM push_devices WHERE user_id=?1 AND id NOT IN (SELECT id FROM push_devices WHERE user_id=?1 ORDER BY last_seen DESC, id DESC LIMIT ?2)`, user.id, MAX_DEVICES);
  return { ok: true };
}

/** Glöm enhetens token (appen loggar ut eller notiser stängs av): inloggningens egen och/eller den angivna, om den är profilens */
export function unregister(user, b = {}) {
  const token = String(b.token || '').trim().toLowerCase();
  let n = 0;
  if (user.sid != null) n += Number(run('DELETE FROM push_devices WHERE sid=?', user.sid).changes);
  if (TOKEN.test(token)) n += Number(run('DELETE FROM push_devices WHERE token=? AND user_id=?', token, user.id).changes);
  return { ok: true, removed: n };
}

/** Token som reläet rapporterat som ogiltiga */
export function forget(tokens) {
  let n = 0;
  for (const t of tokens || []) n += Number(run('DELETE FROM push_devices WHERE token=?', String(t).toLowerCase()).changes);
  return n;
}

// Avslutade inloggningar: enheterna de registrerade får inga notiser längre (utloggning, profilbyte, borttagen enhet)
onSessionsEnded((gone) => {
  try { run('DELETE FROM push_devices WHERE sid IN (SELECT value FROM json_each(?))', JSON.stringify([...gone])); } catch (e) { console.warn('[push]', e.message); }
});

/** Enheter som inte hörts av på STALE_DAYS dagar glöms (appen registrerar sig igen när den startar) */
export const pruneStale = (at = now()) => Number(run('DELETE FROM push_devices WHERE last_seen < ?', at - STALE_DAYS * 86400).changes);
setInterval(() => { try { pruneStale(); } catch {} }, 86400e3).unref();

export const devicesOf = (uid) => all('SELECT id, token, env, platform, app_version, lang, created, last_seen FROM push_devices WHERE user_id=? ORDER BY last_seen DESC', uid);

/**
 * Push till profilens alla enheter. → { sent, invalid, skipped? } – kastar aldrig. skipped = varför inget skickades
 * ('inga enheter', 'inget relä', 'reläet har ingen push'). Varje språk blir en egen förfrågan till reläet.
 */
export async function pushToUser(uid, { title, body, data, collapseId, threadId } = {}) {
  const devs = devicesOf(uid);
  if (!devs.length) return { sent: 0, invalid: 0, skipped: 'inga enheter' };
  if (!paired()) return { sent: 0, invalid: 0, skipped: 'inget relä' };
  if (await relayPush() === false) return { sent: 0, invalid: 0, skipped: 'reläet har ingen push' };
  const profileLang = get('SELECT lang FROM users WHERE id=?', uid)?.lang;
  const groups = new Map();
  for (const d of devs) {
    const lang = profileLang === 'en' || profileLang === 'sv' ? profileLang : d.lang === 'en' ? 'en' : 'sv';
    (groups.get(lang) || groups.set(lang, []).get(lang)).push({ token: d.token, env: d.env });
  }
  let sent = 0, invalid = 0, error = '';
  for (const [lang, tokens] of groups) {
    try {
      const r = await pushViaRelay({ tokens, alert: { title: resolve(lang, title), body: resolve(lang, body) },
        ...(data ? { data } : {}), ...(collapseId ? { collapseId: String(collapseId) } : {}), ...(threadId ? { threadId: String(threadId) } : {}) });
      sent += r.sent;
      invalid += forget(r.invalid.filter(t => tokens.some(x => x.token === t)));
    } catch (e) {
      error = e.message;
      if (e.push === false) return { sent, invalid, skipped: 'reläet har ingen push' };
    }
  }
  if (error) console.warn(`[push] ${error}`);
  return { sent, invalid, ...(error ? { error } : {}) };
}

/** Skicka utan att vänta (händelser i andra moduler): fel loggas i pushToUser */
export function pushLater(uid, msg) {
  if (!get('SELECT 1 AS x FROM push_devices WHERE user_id=? LIMIT 1', uid)) return;
  pushToUser(uid, msg).catch((e) => console.warn('[push]', e.message));
}

/** Administration: fungerar push via reläet och hur många enheter är registrerade (aldrig token) */
export async function status(viewer) {
  const relay = paired();
  const push = relay ? await relayPush({ maxAge: 60e3 }) : null;
  return {
    relay, push, // push: true (reläet kan skicka), false (reläet saknar nyckel eller är för gammalt), null (inte parad eller nås inte)
    devices: get('SELECT COUNT(*) AS n FROM push_devices').n,
    users: get('SELECT COUNT(DISTINCT user_id) AS n FROM push_devices').n,
    mine: viewer ? get('SELECT COUNT(*) AS n FROM push_devices WHERE user_id=?', viewer.id).n : 0
  };
}
