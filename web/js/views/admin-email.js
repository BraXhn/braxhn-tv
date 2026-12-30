// Administration – E-post (valfritt): leverantör (Microsoft 365 eller en SMTP-tjänst), avsändare, vilka mejl som skickas,
// svar på supportärenden via e-post, testmejl och status (senast skickat, senaste fel, kön). Hemligheterna (klienthemlighet,
// lösenord) visas aldrig – bara att de finns. Servern: server/email.js och server/routes/email.js. Guiden: docs/epost.md.
// @lazy – laddas vid behov (LAZY i js/router.js), förladdas inte från index.html (server/http/static.js)
import { $, $$, act, api, esc, toast, t, locale } from '../core.js';
import { confirmDialog } from '../ui/dialog.js';

const when = (s) => s ? new Date(s * 1000).toLocaleString(locale) : '';
const KIND_LABEL = () => ({
  reset: t('Glömt lösenordet? (länk för att välja nytt lösenord)'), invite: t('Inbjudningar per e-post'),
  support: t('Supportärenden: svar och ny status till den som skickade, nya ärenden till administratörerna'),
  requests: t('Önskningar som finns att titta på, lyssna på eller läsa'), digest: t('Sammanfattning av nya filmer och serier (varje dag eller vecka)'),
  account: t('Viktiga kontohändelser (nytt lösenord, inloggning utanför hemmet)')
});
const GUIDE = 'https://github.com/BraXhn/braxhn-tv/blob/main/docs/epost.md';

export function emailHtml(E) {
  const on = E.provider !== 'off';
  const badge = !on ? `<span class="muted small">${t('Av')}</span>` : E.missing ? `<span class="warn-badge">${t('Inte klar')}</span>` : `<span class="ok-badge">${t('På')}</span>`;
  const sel = (v, cur) => v === cur ? 'selected' : '';
  const st = E.status || {};
  const g = E.graph, s = E.smtp;
  const kinds = KIND_LABEL();
  return `<h2>${t('E-post')} ${badge}</h2>
    <p class="muted small">${t('Valfritt. Med e-post kan servern skicka länkar för nytt lösenord, inbjudningar, svar på supportärenden, uppfyllda önskningar och nyheter i biblioteket. Utan e-post fungerar allt som vanligt. Varje användare väljer själv under Mitt konto vilka mejl hen vill ha.')}
      <a href="${GUIDE}" target="_blank" rel="noopener">${t('Steg för steg-guide')}</a></p>
    <form id="emform">
      <div class="row"><div style="flex:1;min-width:220px"><label for="emprov">${t('Skicka med')}</label>
        <select id="emprov"><option value="off" ${sel('off', E.provider)}>${t('Av – ingen e-post')}</option>
          <option value="graph" ${sel('graph', E.provider)}>${t('Microsoft 365 (rekommenderas för Outlook och Exchange)')}</option>
          <option value="smtp" ${sel('smtp', E.provider)}>${t('Annan e-posttjänst (SMTP)')}</option></select></div></div>
      <div id="emfields" ${on ? '' : 'hidden'}>
      <div class="row"><div style="flex:1;min-width:220px"><label for="emfrom">${t('Avsändaradress')}</label><input id="emfrom" type="email" value="${esc(E.from)}" placeholder="support@braxhn.net" autocomplete="off"></div>
        <div style="flex:1;min-width:180px"><label for="emname">${t('Avsändarens namn')}</label><input id="emname" value="${esc(E.fromName)}" maxlength="80"></div></div>
      <fieldset id="emgraph" ${E.provider === 'graph' ? '' : 'hidden'} style="border:0;padding:0;margin:0">
        <p class="muted small">${t('Skapa en appregistrering i Microsoft Entra med applikationsbehörigheterna <b>Mail.Send</b> och <b>Mail.ReadWrite</b>, godkänn dem som administratör och begränsa appen till brevlådan. Guiden visar hur.')}</p>
        <div class="row"><div style="flex:1;min-width:220px"><label for="emten">${t('Katalog-id (Klientorganisations-id)')}</label><input id="emten" value="${esc(g.tenant)}" placeholder="12345678-aaaa-bbbb-cccc-1234567890ab" autocomplete="off" spellcheck="false"></div>
          <div style="flex:1;min-width:220px"><label for="emcli">${t('Klient-id (Program-id)')}</label><input id="emcli" value="${esc(g.clientId)}" placeholder="12345678-aaaa-bbbb-cccc-1234567890ab" autocomplete="off" spellcheck="false"></div></div>
        <div class="row"><div style="flex:1;min-width:220px"><label for="emsec">${t('Klienthemlighet (Värde)')}</label>
          <input id="emsec" type="password" autocomplete="new-password" placeholder="${g.secretSet ? t('Sparad – lämna tomt för att behålla') : ''}"></div>
          <div style="flex:1;min-width:220px"><label for="embox">${t('Brevlåda (lämna tomt för avsändaradressen)')}</label><input id="embox" type="email" value="${esc(g.mailbox)}" placeholder="${esc(E.from || 'support@braxhn.net')}" autocomplete="off"></div></div>
        ${g.secretSet && !g.secretOk ? `<p class="err small">${t('Den sparade hemligheten kan inte läsas (nyckelfilen email.key har bytts) – klistra in den igen.')}</p>` : ''}
        <label class="switch"><input type="checkbox" id="emrecv" ${E.receive ? 'checked' : ''}> ${t('Ta emot svar på supportärenden via e-post')}</label>
        <p class="muted small">${t('Mejlen om ärenden får en egen svarsadress (till exempel support+t12-…@). Den som svarar på mejlet får svaret inlagt i ärendet, precis som i appen. Bara svar från den som skickade ärendet eller en administratör tas med, och servern rör inga andra mejl i brevlådan. Servern tittar efter nya svar varannan minut.')}</p>
      </fieldset>
      <fieldset id="emsmtp" ${E.provider === 'smtp' ? '' : 'hidden'} style="border:0;padding:0;margin:0">
        <p class="muted small">${t('Till exempel Brevo, SMTP2GO eller Gmail med applösenord. Med SMTP kan servern bara skicka – svar på ärenden via e-post kräver Microsoft 365. Microsoft 365 stänger av inloggning med lösenord för SMTP – välj Microsoft 365 ovan i stället.')}</p>
        <div class="row"><div style="flex:2;min-width:200px"><label for="emhost">${t('E-postserver')}</label><input id="emhost" value="${esc(s.host)}" placeholder="smtp-relay.brevo.com" autocomplete="off" spellcheck="false"></div>
          <div style="flex:1;min-width:110px"><label for="emport">${t('Port')}</label><input id="emport" type="number" min="1" max="65535" value="${+s.port || 587}"></div>
          <div style="flex:1;min-width:180px"><label for="emsecu">${t('Kryptering')}</label><select id="emsecu">
            <option value="starttls" ${sel('starttls', s.security)}>${t('STARTTLS (port 587)')}</option><option value="tls" ${sel('tls', s.security)}>${t('TLS (port 465)')}</option>
            <option value="none" ${sel('none', s.security)}>${t('Ingen (bara en server i hemnätet)')}</option></select></div></div>
        <div class="row"><div style="flex:1;min-width:200px"><label for="emuser">${t('Användarnamn')}</label><input id="emuser" value="${esc(s.user)}" autocomplete="off"></div>
          <div style="flex:1;min-width:200px"><label for="empass">${t('Lösenord')}</label><input id="empass" type="password" autocomplete="new-password" placeholder="${s.passSet ? t('Sparat – lämna tomt för att behålla') : ''}"></div></div>
        <label class="switch"><input type="checkbox" id="emverify" ${s.tlsVerify ? 'checked' : ''}> ${t('Kontrollera serverns certifikat (stäng bara av för en server i hemnätet med eget certifikat)')}</label>
      </fieldset>
      <label style="margin-top:10px">${t('Skicka')}</label>
      ${Object.keys(E.allKinds).map(k => `<label class="switch"><input type="checkbox" data-emk="${k}" ${E.kinds.includes(k) ? 'checked' : ''}> ${esc(kinds[k] || k)}</label>`).join('')}
      ${E.publicUrl ? `<p class="muted small">${t('Länkar i mejlen går till {v}.', { v: `<code>${esc(E.publicUrl)}</code>` })}</p>`
        : `<p class="err small">${t('Servern har ingen publik adress, så mejlen kan inte innehålla länkar. Ange den under Inställningar (Publik adress) eller koppla ett relä.')}</p>`}
      </div>
      <div class="row" style="margin-top:12px"><button class="primary">${t('Spara')}</button></div>
    </form>
    ${on ? `<div id="emstatus" style="margin-top:14px">
      ${E.missing ? `<p class="err small">${esc(E.missing)}</p>` : ''}
      <p class="small" role="status">${st.lastOk ? t('Senast skickat {v}.', { v: esc(when(st.lastOk)) }) : t('Inget skickat ännu.')}
        ${+st.sent ? t('{n} mejl skickade.', { n: +st.sent }) : ''} ${+E.queued ? t('{n} i kö.', { n: +E.queued }) : ''}</p>
      ${st.lastError ? `<p class="err small">${t('Senaste fel ({v}): {v2}', { v: esc(when(st.lastErrorAt)), v2: esc(st.lastError) })}</p>` : ''}
      ${E.receiveSupported && E.receive && E.receiving ? `<p class="small muted">${E.receiving.lastPoll ? t('Brevlådan lästes senast {v}. {n} svar inlagda, {m} nekade.', { v: esc(new Date(E.receiving.lastPoll).toLocaleTimeString(locale)), n: +E.receiving.added, m: +E.receiving.rejected }) : ''}
        ${E.receiving.lastError ? `<span class="err">${t('Läsa brevlådan: {v}', { v: esc(E.receiving.lastError) })}</span>` : ''}</p>` : ''}
      <form id="emtest" class="row" style="align-items:flex-end"><div style="flex:1;min-width:220px"><label for="emto">${t('Skicka testmejl till')}</label><input id="emto" type="email" placeholder="${t('din@adress.se')}" required></div>
        <button class="ghost" ${E.missing ? 'disabled' : ''}>${t('Skicka testmejl')}</button>
        ${E.receiveSupported && E.receive && !E.missing ? `<button type="button" class="ghost" id="empoll">${t('Hämta svar nu')}</button>` : ''}
        ${+E.queued ? `<button type="button" class="ghost" id="emretry">${t('Försök igen nu')}</button><button type="button" class="ghost" id="emclear">${t('Töm kön')}</button>` : ''}</form>
    </div>` : ''}`;
}

export async function adminEmail(data) {
  const el = $('#adm-email'); if (!el) return;
  const E = data || await api('/admin/email');
  if (!el.isConnected) return;
  el.innerHTML = emailHtml(E);
  const again = (d) => adminEmail(d).catch(() => {});
  const prov = $('#emprov', el);
  prov.onchange = () => {
    $('#emfields', el).hidden = prov.value === 'off';
    $('#emgraph', el).hidden = prov.value !== 'graph';
    $('#emsmtp', el).hidden = prov.value !== 'smtp';
  };
  $('#emform', el).onsubmit = act(async (e) => {
    e.preventDefault();
    const v = (id) => $(id, el).value.trim();
    const body = { provider: prov.value, from: v('#emfrom'), fromName: v('#emname'), kinds: $$('[data-emk]', el).filter(x => x.checked).map(x => x.dataset.emk) };
    if (prov.value === 'graph') { body.graph = { tenant: v('#emten'), clientId: v('#emcli'), mailbox: v('#embox'), secret: $('#emsec', el).value }; body.receive = $('#emrecv', el).checked; }
    if (prov.value === 'smtp') body.smtp = { host: v('#emhost'), port: +v('#emport') || 587, security: $('#emsecu', el).value, user: v('#emuser'), pass: $('#empass', el).value, tlsVerify: $('#emverify', el).checked };
    const r = await api('/admin/email', { method: 'PUT', body });
    toast(r.provider === 'off' ? t('E-post avstängd') : r.missing ? t('Sparat – {v}', { v: r.missing }) : t('Sparat – skicka ett testmejl för att se att det fungerar'));
    again(r);
  });
  if ($('#emtest', el)) $('#emtest', el).onsubmit = act(async (e) => {
    e.preventDefault();
    const r = await api('/admin/email/test', { method: 'POST', body: { to: $('#emto', el).value.trim() } });
    toast(r.read === true ? t('Testmejl skickat till {v} – och servern kan läsa brevlådan', { v: r.to })
      : typeof r.read === 'string' ? t('Testmejl skickat till {v}, men servern kan inte läsa brevlådan: {v2}', { v: r.to, v2: r.read })
        : t('Testmejl skickat till {v}', { v: r.to }));
    again(r.view);
  });
  if ($('#empoll', el)) $('#empoll', el).onclick = act(async () => {
    const r = await api('/admin/email/poll', { method: 'POST' });
    toast(t('{n} nya svar inlagda', { n: +r.added || 0 }));
    again(r.view);
  });
  if ($('#emretry', el)) $('#emretry', el).onclick = act(async () => again(await api('/admin/email/retry', { method: 'POST' })));
  if ($('#emclear', el)) $('#emclear', el).onclick = act(async () => {
    if (!await confirmDialog(t('Ta bort alla mejl som väntar i kön? De skickas då aldrig.'), { okLabel: t('Töm kön'), danger: true })) return;
    again(await api('/admin/email/queue', { method: 'DELETE' }));
  });
}
