// Vyer: inloggning, första kontot och profilval ("Vem tittar?")
// @lazy – laddas vid behov (LAZY i js/router.js), förladdas inte från index.html (server/http/static.js)
import { $, $$, act, api, esc, hue, main, me, pageAfterLogin, safeColor, store, switchingHere, toast, views, t, locale, lang, setLang } from '../core.js';
import { stopPlayersSaved } from '../lazy.js';
import { passkeyLogin, passkeyOk } from '../passkeys.js';
import { boot } from '../router.js';
import { confirmDialog, promptDialog } from '../ui/dialog.js';
import { codeLogin } from './quickconnect.js';

// Felkoder från enkel inloggning (server/routes/sso.js: #/login/sso/<kod>)
const SSO_ERR = {
  state: () => t('Inloggningen gick ut eller startades i en annan webbläsare. Försök igen.'),
  denied: () => t('Inloggningen avbröts hos leverantören.'),
  token: () => t('Inloggningen kunde inte verifieras. Kontrollera att klockan går rätt på servern och hos leverantören, eller be administratören titta i säkerhetsloggen.'),
  provider: () => t('Leverantören för enkel inloggning svarar inte just nu. Försök igen om en stund.'),
  groups: () => t('Ditt konto är inte med i någon grupp som får använda BraXhn TV.'),
  email: () => t('Din e-postadress är inte tillåten på den här servern.'),
  noaccount: () => t('Det finns inget konto kopplat till din inloggning. Be administratören att skapa ett eller koppla ditt konto.'),
  linked: () => t('Användaren hos leverantören är redan kopplad till ett annat konto.'),
  remote: () => t('Ditt konto får bara användas på hemnätverket'),
  '2fa': () => t('Tvåstegsverifiering krävs för inloggning utanför hemmet. Aktivera den under Mitt konto från hemnätet.'),
  disabled: () => t('Den här inloggningen är avstängd.'),
  blocked: () => t('För många försök. Vänta en stund och försök igen')
};

// Språkval före inloggningen (sparas i kakan bxlang för den här enheten; profilen får språket vid inloggningen)
const langSwitch = () => `<div class="row" style="justify-content:center;margin-top:14px"><label for="lglang" class="sr-only">${t('Språk')}</label>
  <select id="lglang"><option value="sv" lang="sv"${lang === 'sv' ? ' selected' : ''}>Svenska</option><option value="en" lang="en"${lang === 'en' ? ' selected' : ''}>English</option></select></div>`;
const bindLangSwitch = () => { const s = $('#lglang'); if (s) s.onchange = () => setLang(s.value, { save: false }); };

views.login = async (arg, arg2, arg3) => {
  // Tillbaka från enkel inloggning: inloggad (kakan är satt) – vidare som efter en vanlig inloggning
  if (arg === 'done' && me) { location.hash = me.profiles > 1 ? '#/profiles' : pageAfterLogin(); return; }
  if (arg === 'link' && /^[a-f0-9]{64}$/.test(arg2 || '')) return linkView(arg2);
  if (arg === 'sso2fa' && /^[a-f0-9]{64}$/.test(arg2 || '')) return ssoCodeView(arg2);
  if (arg === 'home' && /^[a-f0-9]{64}$/.test(arg2 || '')) return homeLogin(arg2, arg3);
  // E-post (valfritt, server/routes/email.js): Glömt lösenordet?, länken i mejlet, bekräfta adress och avregistrering
  if (arg === 'forgot') return forgotView();
  if (arg === 'reset' && /^[a-f0-9]{64}$/.test(arg2 || '')) return resetView(arg2);
  if (arg === 'verify' && /^[a-f0-9]{64}$/.test(arg2 || '')) return verifyView(arg2);
  if (arg === 'unsub' && /^\d{1,12}\.[a-z]{1,20}\.[a-f0-9]{20}$/.test(arg2 || '')) return unsubView(arg2);
  const [st, sso] = await Promise.all([api('/status'), api('/sso/providers').catch(() => ({ providers: [], ldap: [], localLogin: 'all' }))]);
  const setup = st.needsSetup;
  const ssoErr = arg === 'sso' ? (SSO_ERR[arg2] || SSO_ERR.state)() : '';
  // Kopplingen från Mitt konto misslyckades: tillbaka dit
  if (ssoErr && me) { $('#top').hidden = false; toast(ssoErr, { error: true }); location.hash = '#/account'; return; }
  $('#top').hidden = true;
  const btns = setup ? [] : sso.providers;
  // Bara administratörer loggar in med lösenord (och ingen LDAP): formuläret är reservinloggningen och fälls ihop
  const reserve = !setup && sso.localLogin === 'admin' && !sso.ldap.length && btns.length > 0;
  // Egen rubrik efter läget (skärmläsare och flikens titel): första kontot skapas, annars loggar man in
  main.innerHTML = `<form class="auth" id="f">
    <h1 class="sr-only">${setup ? t('Skapa administratörskonto') : t('Logga in')}</h1>
    <div class="brand"><img class="logo-full" src="/brand/logo.svg" alt="BraXhn TV"></div>
    <p>${setup ? t('Välkommen! Börja med att skapa administratörskontot. Sedan hjälper en kort guide dig att komma igång.') : t('Logga in')}</p>
    ${ssoErr ? `<p class="err" role="alert">${esc(ssoErr)}</p>` : ''}
    ${btns.length ? `<div class="sso-btns">${btns.map(p => `<button type="button" class="${reserve ? 'primary' : 'ghost'}" data-sso="${+p.id}" style="width:100%;margin-top:8px">${t('Logga in med {name}', { name: esc(p.name) })}</button>`).join('')}</div>
      ${reserve ? '' : `<p class="muted small" style="margin:12px 0 0">${t('eller med användarnamn och lösenord')}</p>`}` : ''}
    ${!setup && sso.ldap.length ? `<p class="muted small" style="margin:8px 0 0">${t('Du kan använda ditt konto från {name}.', { name: esc(sso.ldap.join(', ')) })}</p>` : ''}
    ${reserve ? `<details id="reserve"><summary class="muted small" style="margin-top:14px">${t('Reservinloggning för administratörer')}</summary>` : ''}
    <label for="n">${t('Användarnamn')}</label><input id="n" autocomplete="username" required maxlength="64">
    <label for="p">${t('Lösenord')}</label><input id="p" type="password" autocomplete="${setup ? 'new-password' : 'current-password'}" required minlength="${setup ? 10 : 1}">
    ${setup ? t('<p class="muted small" style="text-align:left;margin-top:6px">Minst 10 tecken med blandade tecken, eller minst 14 tecken.</p>') : ''}
    <div id="codebox" hidden><label for="code">${t('Kod från autentiseringsappen (eller reservkod)')}</label>
      <input id="code" inputmode="numeric" autocomplete="one-time-code" maxlength="12"></div>
    <div class="err" id="e"></div>
    ${setup ? '' : `<label class="remember"><input type="checkbox" id="rem" ${store.get('remember', '1') === '1' ? 'checked' : ''}> ${t('Håll mig inloggad i 30 dagar')}</label>`}
    <button class="primary">${setup ? t('Skapa konto') : t('Logga in')}</button>
    ${!setup && st.passwordReset ? `<p class="small" style="margin-top:10px"><a href="#/login/forgot">${t('Glömt lösenordet?')}</a></p>` : ''}
    ${reserve ? '</details>' : ''}
    ${!setup && passkeyOk() ? t('<button type="button" class="ghost" id="pkl" style="width:100%;margin-top:10px">Logga in med passkey</button>') : ''}
    ${!setup && st.quickConnect ? t('<button type="button" class="ghost" id="qcl" style="width:100%;margin-top:10px">Logga in med kod</button><p class="muted small" style="margin-top:6px">Bra på TV: godkänn en kod från telefonen i stället för att skriva lösenord.</p>') : ''}
    ${langSwitch()}</form>`;
  bindLangSwitch();
  if ($('#qcl')) $('#qcl').onclick = () => codeLogin({ remember: remember(), onCancel: () => views.login() });
  if ($('#pkl')) $('#pkl').onclick = async () => {
    try { await passkeyLogin(remember()); await boot(); location.hash = me.profiles > 1 ? '#/profiles' : pageAfterLogin(); }
    catch (e) { $('#e').textContent = e.name === 'NotAllowedError' ? t('Avbrutet') : e.message; }
  };
  // "Håll mig inloggad": valet sparas till nästa gång. Utan det glömmer webbläsaren inloggningen när den stängs.
  const remember = () => { const r = $('#rem'); if (!r) return true; store.set('remember', r.checked ? '1' : '0'); return r.checked; };
  $$('[data-sso]').forEach(b => b.onclick = () => { location.href = `/api/sso/oidc/${+b.dataset.sso}/start?remember=${remember() ? 1 : 0}`; });
  (reserve ? $('[data-sso]') : $('#n')).focus();
  $('#f').onsubmit = async (ev) => {
    ev.preventDefault();
    const body = { name: $('#n').value, password: $('#p').value, remember: remember() };
    if (!$('#codebox').hidden) body.code = $('#code').value.trim();
    try {
      const r = await fetch('/api' + (setup ? '/setup' : '/login'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const d = await r.json().catch(() => ({}));
      if (d.need2fa) { $('#codebox').hidden = false; $('#code').focus(); $('#e').textContent = body.code ? t(d.error || '') : ''; return; }
      // LDAP-användare med samma namn som ett lokalt konto: bekräfta kopplingen med det lokala lösenordet
      if (d.needLink && /^[a-f0-9]{64}$/.test(d.ticket || '')) { location.hash = '#/login/link/' + d.ticket; return; }
      if (!r.ok) throw new Error(d.error ? t(d.error) : t('Fel {status}', { status: r.status }));
      await boot();
      if (d.weakPassword) { toast(t('Ditt lösenord är svagt. Byt det under Mitt konto')); location.hash = '#/account'; }
      else location.hash = setup ? '#/setup/welcome' : me.profiles > 1 ? '#/profiles' : pageAfterLogin();
    } catch (e) { $('#e').textContent = e.message; }
  };
};

// ---------- E-post: Glömt lösenordet?, nytt lösenord, bekräfta adress, avregistrering ----------
// Sidorna visas utloggat (#/login/… släpps igenom av app.js). Koden i adressen står i fragmentet och skickas inte till
// servern med sidan – bara i anropet, och den byts ut i historiken så att den inte blir kvar.
const post = async (path, body) => {
  const r = await fetch('/api' + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(d.error ? t(d.error) : t('Fel {status}', { status: r.status })), { data: d, status: r.status });
  return d;
};
const shell = (title, inner) => {
  $('#top').hidden = !me;
  main.innerHTML = `<form class="auth" id="f"><h1 class="sr-only">${esc(title)}</h1>
    <div class="brand"><img class="logo-full" src="/brand/logo.svg" alt="BraXhn TV"></div><h2 style="margin:6px 0 4px">${esc(title)}</h2>${inner}
    <p class="small" style="margin-top:14px"><a href="${me ? '#/' : '#/login'}">${me ? t('Till startsidan') : t('Tillbaka till inloggningen')}</a></p>${me ? '' : langSwitch()}</form>`;
  bindLangSwitch();
};
function forgotView() {
  shell(t('Glömt lösenordet?'), `<p class="muted small">${t('Skriv ditt användarnamn eller den e-postadress som finns på ditt konto. Om det finns en bekräftad adress skickar servern ett mejl med en länk där du väljer ett nytt lösenord.')}</p>
    <label for="fl">${t('Användarnamn eller e-postadress')}</label><input id="fl" autocomplete="username" required maxlength="254">
    <div class="err" id="e" role="alert"></div><p class="small" id="ok" role="status"></p>
    <button class="primary">${t('Skicka länk')}</button>
    <p class="muted small" style="margin-top:10px">${t('Profiler utan eget lösenord behöver ingen länk. Har du ingen e-postadress på kontot? Be administratören om ett nytt lösenord.')}</p>`);
  $('#fl').focus();
  $('#f').onsubmit = act(async (ev) => {
    ev.preventDefault(); $('#e').textContent = '';
    try { const d = await post('/password/forgot', { login: $('#fl').value.trim() }); $('#ok').textContent = t(d.message); $('#f button.primary').disabled = true; }
    catch (e) { $('#e').textContent = e.message; }
  });
}
async function resetView(token) {
  history.replaceState(null, '', '#/login/reset');
  let info;
  try { info = await post('/password/reset/check', { token }); }
  catch (e) { shell(t('Välj ett nytt lösenord'), `<p class="err" role="alert">${esc(e.message)}</p><p class="small"><a href="#/login/forgot">${t('Be om en ny länk')}</a></p>`); return; }
  shell(t('Välj ett nytt lösenord'), `<p class="muted small">${t('Nytt lösenord för {v}. När du sparat loggas alla enheter ut, och du loggar in igen med det nya lösenordet.', { v: `<b>${esc(info.name)}</b>` })}</p>
    <input type="text" autocomplete="username" value="${esc(info.name)}" hidden>
    <label for="np">${t('Nytt lösenord')}</label><input id="np" type="password" autocomplete="new-password" required minlength="10">
    <label for="np2">${t('Samma lösenord igen')}</label><input id="np2" type="password" autocomplete="new-password" required minlength="10">
    <p class="muted small" style="text-align:left;margin-top:6px">${t('Minst 10 tecken med blandade tecken, eller minst 14 tecken.')}</p>
    <div id="codebox" ${info.need2fa ? '' : 'hidden'}><label for="code">${t('Kod från autentiseringsappen (eller reservkod)')}</label>
      <input id="code" inputmode="numeric" autocomplete="one-time-code" maxlength="12" ${info.need2fa ? 'required' : ''}></div>
    <div class="err" id="e" role="alert"></div>
    <button class="primary">${t('Spara nytt lösenord')}</button>`);
  $('#np').focus();
  $('#f').onsubmit = act(async (ev) => {
    ev.preventDefault(); $('#e').textContent = '';
    if ($('#np').value !== $('#np2').value) { $('#e').textContent = t('Lösenorden är inte likadana'); return; }
    const body = { token, password: $('#np').value };
    if (!$('#codebox').hidden) body.code = $('#code').value.trim();
    try { await post('/password/reset', body); }
    catch (e) { if (e.data?.need2fa) { $('#codebox').hidden = false; $('#code').focus(); } $('#e').textContent = e.message; return; }
    toast(t('Lösenordet är bytt. Logga in med det nya'));
    location.replace('#/login');
  });
}
async function verifyView(token) {
  history.replaceState(null, '', '#/login/verify');
  shell(t('Bekräfta e-postadress'), `<p class="small" id="ok" role="status">${t('Bekräftar…')}</p>`);
  try { const d = await post('/email/verify', { token }); $('#ok').innerHTML = t('Klart! {v} är nu ditt kontos e-postadress.', { v: `<b>${esc(d.email)}</b>` }); }
  catch (e) { $('#ok').className = 'err'; $('#ok').textContent = e.message; }
}
async function unsubView(token) {
  const KIND = { support: t('mejl om supportärenden'), requests: t('mejl om önskningar'), account: t('mejl om viktiga kontohändelser'), digest: t('sammanfattningen av nya filmer och serier') };
  let info;
  try { info = await api('/email/optout/' + token); }
  catch (e) { shell(t('Sluta få mejl'), `<p class="err" role="alert">${esc(e.message)}</p>`); return; }
  shell(t('Sluta få mejl'), info.subscribed
    ? `<p>${t('Vill du sluta få {v}?', { v: esc(KIND[info.kind] || info.kind) })}</p><p class="muted small">${t('Du kan slå på dem igen under Mitt konto → E-post.')}</p>
      <div class="err" id="e" role="alert"></div><button class="primary">${t('Sluta skicka')}</button>`
    : `<p role="status">${t('Du får inte längre {v}.', { v: esc(KIND[info.kind] || info.kind) })}</p><p class="muted small">${t('Du kan slå på dem igen under Mitt konto → E-post.')}</p>`);
  $('#f').onsubmit = act(async (ev) => {
    ev.preventDefault();
    try { await post('/email/unsubscribe/' + token, {}); unsubView(token); } catch (e) { $('#e').textContent = e.message; }
  });
}

// ---------- Hemadressen (#/login/home/<kod>[/<sida>]) ----------
// Mitt konto → Snabbare hemma och Windows-appen skickar hit från den publika adressen med en engångskod
// (server/routes/local.js). Koden gäller bara på hemnätet, en gång och i två minuter; den står i fragmentet (skickas
// inte till servern i adressen) och byts ut i historiken direkt. <sida> är den urlkodade sidan man var på (#/item/5),
// så att man hamnar där i stället för på startsidan. Bara en sida i appen (#/…) godtas, aldrig en annan adress.
export function homeBack(raw) {
  let h = '';
  try { h = decodeURIComponent(String(raw || '')); } catch { return ''; }
  if (h.length > 500 || !/^#\/(?!\/)[^\s\\#]*$/.test(h) || /^#\/(login|profiles|invite)(\/|\?|$)/.test(h)) return '';
  return h;
}
async function homeLogin(code, back) {
  const redeem = async (confirm) => {
    const r = await fetch('/api/local/redeem', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code, confirm }) });
    const d = await r.json().catch(() => ({}));
    // Länken hör till ett annat konto än det som är inloggat här: byt bara om man själv vill
    if (d.code === 'other_account') {
      if (!await confirmDialog(t('Länken loggar in dig som {name}. Fortsätt bara om du öppnade den själv.', { name: d.name }), { title: t('Byta konto?'), okLabel: t('Byt konto') })) throw new Error('');
      return redeem(true);
    }
    if (!r.ok) throw new Error(d.error ? t(d.error) : t('Fel {status}', { status: r.status }));
  };
  if (!me) {
    try { await redeem(); await boot(); } catch (e) { toast(e.message, { error: true }); location.replace('#/login'); return; }
  } else {
    // Redan inloggad här: koden löses ändå in när den gäller, så att profilen blir densamma som på den publika adressen
    // (Windows-appen skickar bara en kod när profilen här är en annan, t.ex. en vuxen när barnprofilen tittar utifrån).
    // Gäller den inte (använd, gammal): kvar som förut. Bytet görs här – sena anrop med den förra profilen laddar inte om.
    let ok = false;
    switchingHere(true);
    try { await redeem(); ok = true; } catch {}
    try { if (ok) await boot(); } finally { switchingHere(false); }
  }
  // Samma profil som på den publika adressen (koden hör till den): ingen profilväljare när sidan är känd
  const page = homeBack(back);
  location.replace(page || (me.profiles > 1 ? '#/profiles' : '#/'));
}

// ---------- Enkel inloggning: koppla till ett befintligt konto (#/login/link/<biljett>) ----------
// Servern skapar biljetten när användaren hos leverantören har samma namn eller e-post som ett konto här som inte är
// kopplat. Kontot tas aldrig över automatiskt: det befintliga kontots lösenord (och ev. tvåstegskod) krävs.
async function linkView(tk) {
  $('#top').hidden = true;
  const r = await fetch('/api/sso/link/' + tk).catch(() => null);
  const d = r ? await r.json().catch(() => ({})) : {};
  if (!r?.ok) {
    main.innerHTML = `<div class="auth"><div class="brand"><img class="logo-full" src="/brand/logo.svg" alt="BraXhn TV"></div>
      <p>${esc(d.error ? t(d.error) : t('Länken har gått ut. Logga in igen'))}</p><a class="btn ghost" href="#/login">${t('Till inloggningen')}</a></div>`;
    return;
  }
  main.innerHTML = `<form class="auth" id="f">
    <div class="brand"><img class="logo-full" src="/brand/logo.svg" alt="BraXhn TV"></div>
    <h1 style="font-size:1.25rem">${t('Koppla till ditt konto')}</h1>
    <p>${t('Det finns redan ett konto som heter {account}. Är det ditt? Ange lösenordet för {account} så kopplas det till {provider}. Sedan loggar du in med {provider}.', { account: `<b>${esc(d.account)}</b>`, provider: esc(d.provider) })}</p>
    ${d.identity ? `<p class="muted small">${t('Inloggad hos {provider} som {identity}. Koppla bara om det är du.', { provider: esc(d.provider), identity: `<b>${esc(d.identity)}</b>` })}</p>` : ''}
    <label for="p">${t('Lösenord för {account}', { account: esc(d.account) })}</label><input id="p" type="password" autocomplete="current-password" required>
    <div id="codebox" ${d.need2fa ? '' : 'hidden'}><label for="code">${t('Kod från autentiseringsappen (eller reservkod)')}</label>
      <input id="code" inputmode="numeric" autocomplete="one-time-code" maxlength="12"></div>
    <div class="err" id="e"></div>
    <button class="primary">${t('Koppla och logga in')}</button>
    ${d.canCreate ? `<button type="button" class="ghost" id="newacc" style="width:100%;margin-top:10px">${t('Det är inte mitt konto. Skapa ett nytt')}</button>` : ''}
    <a class="btn ghost" href="#/login" style="width:100%;margin-top:10px">${t('Avbryt')}</a></form>`;
  $('#p').focus();
  const submit = async (body) => {
    try {
      const res = await fetch('/api/sso/link/' + tk, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const j = await res.json().catch(() => ({}));
      if (j.need2fa) { $('#codebox').hidden = false; $('#code').focus(); $('#e').textContent = body.code ? t(j.error || '') : ''; return; }
      if (!res.ok) throw new Error(j.error ? t(j.error) : t('Fel {status}', { status: res.status }));
      if (j.app) return backToApp(j.app);
      await boot();
      toast(body.create ? t('Välkommen! Ditt konto är skapat') : t('Kontot är kopplat'));
      location.hash = me.profiles > 1 ? '#/profiles' : pageAfterLogin();
    } catch (e) { $('#e').textContent = e.message; }
  };
  $('#f').onsubmit = (ev) => { ev.preventDefault(); const body = { password: $('#p').value }; if (!$('#codebox').hidden) body.code = $('#code').value.trim(); submit(body); };
  if ($('#newacc')) $('#newacc').onclick = () => submit({ create: true });
}

// ---------- Enkel inloggning: kontots egen tvåstegskod (#/login/sso2fa/<biljett>) ----------
// Leverantören sköter inte tvåstegsverifieringen (administratören har inte markerat det), så kontots kod krävs som vid
// inloggning med lösenord. Biljetten gäller bara i webbläsaren som loggade in hos leverantören (server/sso.js ticketFor).
async function ssoCodeView(tk) {
  $('#top').hidden = true;
  const r = await fetch('/api/sso/mfa/' + tk).catch(() => null);
  const d = r ? await r.json().catch(() => ({})) : {};
  if (!r?.ok) {
    main.innerHTML = `<div class="auth"><div class="brand"><img class="logo-full" src="/brand/logo.svg" alt="BraXhn TV"></div>
      <p>${esc(d.error ? t(d.error) : t('Länken har gått ut. Logga in igen'))}</p><a class="btn ghost" href="#/login">${t('Till inloggningen')}</a></div>`;
    return;
  }
  main.innerHTML = `<form class="auth" id="f">
    <div class="brand"><img class="logo-full" src="/brand/logo.svg" alt="BraXhn TV"></div>
    <h1 style="font-size:1.25rem">${t('Tvåstegsverifiering')}</h1>
    <p>${t('Du är inloggad hos {provider} som {account}. Ange koden från din autentiseringsapp för att fortsätta.', { provider: esc(d.provider), account: `<b>${esc(d.account)}</b>` })}</p>
    <label for="code">${t('Kod från autentiseringsappen (eller reservkod)')}</label>
    <input id="code" inputmode="numeric" autocomplete="one-time-code" maxlength="12" required>
    <div class="err" id="e"></div>
    <button class="primary">${t('Logga in')}</button>
    <a class="btn ghost" href="#/login" style="width:100%;margin-top:10px">${t('Avbryt')}</a></form>`;
  $('#code').focus();
  $('#f').onsubmit = async (ev) => {
    ev.preventDefault();
    try {
      const res = await fetch('/api/sso/mfa/' + tk, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: $('#code').value.trim() }) });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error ? t(j.error) : t('Fel {status}', { status: res.status }));
      if (j.app) return backToApp(j.app);
      await boot();
      location.hash = me.profiles > 1 ? '#/profiles' : pageAfterLogin();
    } catch (e) { $('#e').textContent = e.message; $('#code').select(); }
  };
}

// ---------- Enkel inloggning i en app: tillbaka till appen ----------
// Inloggningen startades i appens webbläsarflik (server/routes/sso.js toApp): fliken skickas till appens egen adress med
// en engångskod som bara appen kan lösa in. Bara appens adresser godtas. Knappen finns om webbläsaren inte byter själv.
export const appReturnOk = (url) => /^(braxhntv|net\.braxhn\.tv):\/\/sso\?[\w=&%.-]+$/.test(String(url || ''));
function backToApp(url) {
  if (!appReturnOk(url)) { $('#e').textContent = t('Länken har gått ut. Logga in igen'); return; }
  main.innerHTML = `<div class="auth"><div class="brand"><img class="logo-full" src="/brand/logo.svg" alt="BraXhn TV"></div>
    <h1 style="font-size:1.25rem">${t('Klart!')}</h1><p>${t('Gå tillbaka till appen för att fortsätta.')}</p>
    <a class="btn primary" id="toapp" style="width:100%">${t('Öppna appen')}</a></div>`;
  $('#toapp').href = url;
  location.href = url;
}

// ---------- Inbjudan (#/invite/<token>): mottagaren skapar ett eget konto ----------
// Rättigheterna (bibliotek, nedladdning …) har administratören valt i inbjudan; servern kontrollerar allt (server/invites.js).
// På iPhone och iPad: knappen Öppna i BraXhn TV-appen ger appen serverns adress och inbjudan (apps/apple/Shared/InviteLinkCore.swift)
const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const appInviteLink = (origin, token) => `braxhntv://invite?server=${encodeURIComponent(origin)}&token=${token}`;
views.invite = async (token) => {
  $('#top').hidden = true;
  const tm = /^[a-f0-9]{64}$/.test(token || '') ? token : '';
  const r = tm ? await fetch('/api/invite/' + tm).catch(() => null) : null;
  const d = r ? await r.json().catch(() => ({})) : {};
  if (!r?.ok) {
    main.innerHTML = `<div class="auth"><div class="brand"><img class="logo-full" src="/brand/logo.svg" alt="BraXhn TV"></div>
      <p>${esc(d.error ? t(d.error) : t('Inbjudan är ogiltig, redan använd eller har gått ut'))}</p>
      <p class="muted small">${t('Be den som skickade länken om en ny.')}</p><a class="btn ghost" href="#/login">${t('Till inloggningen')}</a></div>`;
    return;
  }
  main.innerHTML = `<form class="auth" id="f">
    <div class="brand"><img class="logo-full" src="/brand/logo.svg" alt="BraXhn TV"></div>
    ${isIOS() ? `<div class="app-or"><a class="btn primary app-open" href="${esc(appInviteLink(location.origin, tm))}">${t('Öppna i BraXhn TV-appen')}</a>
      <p class="muted small">${t('Har du appen på telefonen fyller den i serverns adress själv. Annars kan du fortsätta här i webbläsaren.')}</p></div>` : ''}
    <p>${t('Du har bjudits in till {v}. Välj ett namn och ett lösenord för ditt konto.', { v: esc(d.name || 'BraXhn TV') })}</p>
    ${me ? `<p class="muted small">${t('Du är inloggad som {name}. Skapar du ett konto loggas du in på det i stället.', { name: esc(me.name) })}</p>` : ''}
    ${d.homeOnly && !d.atHome ? t('<p class="err">Den här inbjudan gäller bara hemnätverket. Öppna länken hemma.</p>') : ''}
    <label for="n">${t('Användarnamn')}</label><input id="n" autocomplete="username" required maxlength="64">
    <label for="p">${t('Lösenord')}</label><input id="p" type="password" autocomplete="new-password" required minlength="10">
    <p class="muted small" style="text-align:left;margin-top:6px">${t('Minst 10 tecken med blandade tecken, eller minst 14 tecken.')}</p>
    <div class="err" id="e"></div>
    <label class="remember"><input type="checkbox" id="rem" ${store.get('remember', '1') === '1' ? 'checked' : ''}> ${t('Håll mig inloggad i 30 dagar')}</label>
    <button class="primary">${t('Skapa konto')}</button>
    <p class="muted small" style="margin-top:10px">${t('Giltig till {v}. Länken fungerar en gång.', { v: esc(new Date(d.expires * 1000).toLocaleDateString(locale)) })}</p></form>`;
  $('#n').focus();
  $('#f').onsubmit = async (ev) => {
    ev.preventDefault();
    const remember = $('#rem').checked;
    store.set('remember', remember ? '1' : '0');
    try {
      const res = await fetch('/api/invite/' + tm, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: $('#n').value, password: $('#p').value, remember }) });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error ? t(j.error) : t('Fel {status}', { status: res.status }));
      await boot();
      toast(t('Välkommen! Ditt konto är skapat'));
      location.hash = '#/';
    } catch (e) { $('#e').textContent = e.message; }
  };
};

// ---------- Profiler: "Vem tittar?" ----------
views.profiles = async () => {
  const d = await api('/profiles');
  $('#top').hidden = true;
  main.innerHTML = `<div class="profiles"><h1>${t('Vem tittar?')}</h1><div class="plist">${d.profiles.map(p => {
    const h = hue(p.name);
    return `<button class="pcard" data-pid="${p.id}" data-pin="${p.hasPin ? 1 : 0}" data-kid="${p.kid ? 1 : 0}">
      <span class="pav" aria-hidden="true" style="background:${esc(safeColor(p.color)) || `hsl(${h} 55% 36%)`}">${esc(p.name.slice(0, 1).toUpperCase())}</span>
      <span>${esc(p.name)}</span>${p.kid ? `${t('<small class="muted">Barn · max {maxAge} år</small>', { maxAge: p.maxAge })}` : p.hasPin ? '<small class="muted">PIN</small>' : ''}</button>`;
  }).join('')}</div>
  <div class="row" style="justify-content:center;margin-top:30px"><button class="ghost" id="pdone">${t('Fortsätt som {name}', { name: esc(me.name) })}</button></div></div>`;
  $('#pdone').onclick = () => { $('#top').hidden = false; location.hash = '#/'; };
  $$('[data-pid]').forEach(b => b.onclick = async () => {
    const id = +b.dataset.pid;
    if (id === me.id) { $('#top').hidden = false; location.hash = '#/'; return; }
    const body = { id };
    const attempt = async () => {
      // Spelarna är oftast redan stängda (route() stänger dem när #/profiles öppnas). Spelar något ändå stoppas det här
      // och dess sista sparning väntas in (högst 3 s) före bytet: efter bytet hör kakan till den nya profilen och
      // sparningen nekas med 409 (test/web-progress-profile.test.js, profilbyte i samma flik)
      await stopPlayersSaved();
      // Bytet görs här: sena anrop med den gamla profilen får 409 och ska inte ladda om fliken (core.js)
      switchingHere(true);
      const r = await fetch('/api/profiles/switch', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null);
      if (!r?.ok) switchingHere(false);
      if (!r) return toast(t('Kunde inte byta profil'));
      const j = await r.json().catch(() => ({}));
      const name = b.querySelector('span:not(.pav)')?.textContent || t('profilen');
      if (j.needPin) {
        const pin = await promptDialog('PIN', { title: t('PIN för {name}', { name }), text: body.pin ? t('Fel PIN. Försök igen.') : '', type: 'pin', required: true, pattern: '[0-9]{4,8}', okLabel: t('Byt profil') });
        if (!pin) return; body.pin = pin; return attempt();
      }
      if (j.needPassword) {
        const pw = await promptDialog(t('Huvudkontots lösenord'), { title: t('Byt till {name}', { name }), text: body.password ? t('Fel lösenord. Försök igen.') : '', type: 'password', required: true, okLabel: t('Byt profil') });
        if (!pw) return; body.password = pw; return attempt();
      }
      if (!r.ok) return toast(j.error || t('Kunde inte byta profil'));
      try { await boot(); } finally { switchingHere(false); }
      location.hash = '#/';
    };
    act(attempt)();
  });
};
