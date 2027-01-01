// Hemma via den publika adressen (server/localaddr.js): serverns adresser på hemnätet, provanropet som bara svarar på
// hemnätet, och webbens byte till hemadressen med en engångskod. Inget här ändrar vad som räknas som hemma – det
// avgörs som förut av isTrusted/isLocalReq för varje förfrågan.
import { get, now } from '../db.js';
import { send, fail, readJson, clientIp, isHttps, isLocalReq } from '../util.js';
import { audit, cookieHeader, createSession } from '../auth.js';
import { route, pub, user } from '../http/router.js';
import * as local from '../localaddr.js';
import * as homewan from '../homewan.js';

const NOSTORE = { 'Cache-Control': 'no-store' };

// Inloggade (webb och app): adresserna att prova och ett nytt prov. here = förfrågan kommer redan från hemnätet.
// remote = servern räknar förfrågan som utanför hemmet när den väljer kvalitet (samma som remote i /api/status): apparna
// mäter uppkopplingen och skickar bw bara när det är true (docs/arkitektur.md, Hemma eller utanför i apparna).
route('GET', '/api/local', user, (c) => {
  const { n, proof } = local.challenge();
  // Via den publika adressen: kom ihåg klientens adress för provet – svarar pingen på hemnätet är adressen hemmets
  if (!isLocalReq(c.req)) homewan.notePending(n, clientIp(c.req), parseInt(n));
  send(c.res, 200, { id: local.serverId(), here: isLocalReq(c.req), remote: !homewan.atHomeForQuality(c.req), addrs: local.addresses(), n, proof, ttl: local.TTL }, NOSTORE);
});

// Provanropet på hemadressen. Utan inloggning (appen skickar ingen inloggning förrän adressen är bevisad), men svarar
// bara på hemnätet – utifrån och via reläet finns det inte (404), så ingen annan maskin kan låna svaret.
route('GET', '/api/local/ping', pub, (c) => {
  if (!isLocalReq(c.req)) return fail(c.res, 404, 'Okänd endpoint');
  const proof = local.proof(c.q.get('n'));
  if (!proof) return fail(c.res, 400, 'Provet har gått ut. Försök igen');
  // Bevisar hemmets publika adress bara med appens egen rubrik: en webbsida utifrån som en webbläsare hemma öppnar kan
  // ladda pingen (t.ex. som bild), men kan inte skicka en egen rubrik till en annan adress utan CORS – och pingen har ingen
  if (c.req.headers['x-braxhn-home'] === '1') homewan.confirm(c.q.get('n'));
  send(c.res, 200, { id: local.serverId(), proof }, NOSTORE);
});

// Webben: en engångskod för att öppna hemadressen inloggad (bara webbens inloggning – apparna byter adress själva)
route('POST', '/api/local/handoff', user, (c) => {
  if (c.user.kind !== 'web') return fail(c.res, 400, 'Bara för webben');
  const addrs = local.addresses();
  if (!addrs.length) return fail(c.res, 404, 'Servern känner inte till någon adress på hemnätet. Administratören kan ange den under Administration → Hemadressen.');
  const wan = isLocalReq(c.req) ? null : clientIp(c.req);
  send(c.res, 200, { code: local.newCode(c.user.id, !!c.user.remember, c.user.sid, wan), addrs, ttl: local.TTL }, NOSTORE);
});

// På hemadressen: koden blir en vanlig webbinloggning för samma profil. Bara från hemnätet, en gång, inom två minuter.
// Samma skydd mot inloggning från annan webbplats som /api/login (router.js).
route('POST', '/api/local/redeem', pub, async (c) => {
  const ip = clientIp(c.req);
  if (!isLocalReq(c.req)) return fail(c.res, 403, 'Det här fungerar bara på hemnätverket');
  const { code, confirm } = await readJson(c.req, 4096);
  // Ett annat hushålls konto är redan inloggat här: fråga först (koden förbrukas inte). Annars kunde någon med ett eget
  // konto få en i hemmet att öppna en länk och omärkligt hamna i fel konto. Inom hushållet byts profilen utan fråga.
  const to = c.user && confirm !== true && get('SELECT name, COALESCE(parent_id, id) AS root FROM users WHERE id=?', local.peekCode(code));
  if (to && to.root !== (c.user.parent_id || c.user.id)) return send(c.res, 409, { error: 'Du är inloggad med ett annat konto', code: 'other_account', name: to.name }, NOSTORE);
  const v = local.takeCode(code);
  // Inloggningen som begärde koden måste finnas kvar (utloggad, borttagen eller utgången: koden gäller inte)
  const alive = v && (v.sid == null || get('SELECT 1 FROM sessions WHERE rowid=? AND user_id=? AND expires > ?', v.sid, v.uid, now()));
  const u = alive && get('SELECT id, name FROM users WHERE id=?', v.uid);
  if (!u) return fail(c.res, 400, 'Länken har redan använts eller gått ut. Öppna den igen från Mitt konto');
  audit('login_ok', { ip, user: u, detail: 'webb, hemadressen' });
  if (v.wan) homewan.prove(v.wan); // koden begärdes från den publika adressen och löstes in hemma
  const token = createSession(u.id, 'web', { ua: c.req.headers['user-agent'], ip, remember: v.remember });
  send(c.res, 200, { ok: true }, { ...NOSTORE, 'Set-Cookie': cookieHeader(token, isHttps(c.req), v.remember) });
});
