// Push-notiser till apparna (server/push.js):
//   POST   /api/push/register   – appen registrerar enhetens token ({ token, env, platform, appVersion }) – bara appinloggningar
//   DELETE /api/push/register   – appen glömmer enheten (utloggning, notiser avstängda); valfritt { token }
//   GET    /api/admin/push      – fungerar push via reläet, antal registrerade enheter (administratör, hemnätet)
//   POST   /api/admin/push/test – testnotis till administratörens egna enheter
import { send, fail, readJson, readJsonLoose } from '../util.js';
import { route, user, admin } from '../http/router.js';
import { langOf, msg } from '../i18n.js';
import * as P from '../push.js';

route('POST', '/api/push/register', user, async (c) => send(c.res, 200, P.register(c.user, await readJson(c.req, 4096), { lang: langOf(c.req, null) })));
route('DELETE', '/api/push/register', user, async (c) => send(c.res, 200, P.unregister(c.user, await readJsonLoose(c.req, 4096))));

route('GET', '/api/admin/push', admin, async (c) => send(c.res, 200, await P.status(c.user)));
route('POST', '/api/admin/push/test', admin, async (c) => {
  if (!P.devicesOf(c.user.id).length) return fail(c.res, 409, 'Du har ingen iPhone eller iPad registrerad. Logga in i appen med ditt konto och tillåt notiser, och prova igen.');
  const r = await P.pushToUser(c.user.id, { title: msg('Testnotis från BraXhn TV'), body: msg('Push-notiser via reläet fungerar.'), data: { kind: 'test' }, collapseId: 'test' });
  if (r.skipped === 'inget relä') return fail(c.res, 409, 'Servern är inte parad med något relä. Para den under Fjärråtkomst via relä först.');
  if (r.skipped) return fail(c.res, 409, 'Reläet kan inte skicka push-notiser. Den som driver reläet behöver lägga in en APNs-nyckel.');
  if (!r.sent) return fail(c.res, 502, r.error ? `Testnotisen gick inte att skicka: ${r.error}` : 'Testnotisen gick inte att skicka. Öppna appen på telefonen och prova igen.');
  send(c.res, 200, r);
});
