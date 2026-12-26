// Enkel inloggning (OIDC, t.ex. Authentik eller Authelia) i appen: regler utan importer, testas i repots
// test/expo-sso.test.js. Samma regler i iOS-appen (apps/apple/Shared/SsoCore.swift) och Android-appen (SsoCore.kt).
//
// Flödet (server/routes/sso.js):
//   1. POST /api/sso/app/begin { provider, redirect: SSO_REDIRECT } → { url, state, secret }. secret stannar i appen.
//   2. url öppnas i webbläsaren. Efter inloggningen hos leverantören skickar servern webbläsaren till
//      braxhntv://sso?code=…&state=… (eller ?error=…&state=…).
//   3. Appen kontrollerar att state är dess egen (ssoReturn) och löser in koden: POST /api/sso/app/redeem
//      { code, secret } → { token, user }. Ingen token står någonsin i en adress.

/** Appens egen adress tillbaka (scheme i app.json); servern godtar bara de adresser den känner till */
export const SSO_REDIRECT = 'braxhntv://sso';

export interface SsoProvider { id: number; name: string }
export interface SsoBegin { url: string; state: string; secret: string }
export type SsoResult = { code: string } | { error: string };

/** Knapparna på inloggningssidan: bara OIDC-leverantörer och bara när servern kan logga in appar (app: true) */
export function ssoButtons(r: any): SsoProvider[] {
  if (!r || r.app !== true || !Array.isArray(r.providers)) return [];
  return r.providers.filter((p: any) => p && p.kind === 'oidc' && Number.isInteger(p.id) && p.id > 0 && typeof p.name === 'string' && p.name)
    .map((p: any) => ({ id: p.id, name: p.name }));
}

/** Svaret från begin, eller null om det inte ser ut som serverns (då öppnas ingenting) */
export function ssoBeginOk(r: any): SsoBegin | null {
  if (!r || typeof r.url !== 'string' || typeof r.state !== 'string' || typeof r.secret !== 'string') return null;
  if (!/^https?:\/\/[^\s]+$/i.test(r.url) || !/^[\w-]{32}$/.test(r.state) || !/^[a-f0-9]{64}$/.test(r.secret)) return null;
  return { url: r.url, state: r.state, secret: r.secret };
}

/**
 * Adressen som appen öppnades med: koden eller felkoden, men bara för den inloggning appen själv startade (state).
 * Allt annat (en annan adress, fel eller saknat state, en kod i fel form) ger null och ignoreras.
 */
export function ssoReturn(url: string | null | undefined, state: string | null | undefined): SsoResult | null {
  if (!url || !state) return null;
  const s = String(url);
  if (!s.toLowerCase().startsWith(SSO_REDIRECT + '?')) return null;
  const q: Record<string, string> = {};
  for (const part of s.slice(SSO_REDIRECT.length + 1).split('#')[0].split('&')) {
    const i = part.indexOf('=');
    if (i <= 0) continue;
    try { q[decodeURIComponent(part.slice(0, i))] = decodeURIComponent(part.slice(i + 1).replace(/\+/g, ' ')); } catch { return null; }
  }
  if (q.state !== state) return null;
  if (q.code && /^[a-f0-9]{64}$/.test(q.code)) return { code: q.code };
  if (q.error && /^[\w-]{1,40}$/.test(q.error)) return { error: q.error };
  return null;
}

/** Felkoderna från servern som har en egen text (övriga visas som 'state': försök igen) */
export const SSO_ERRORS = ['state', 'denied', 'token', 'provider', 'groups', 'email', 'noaccount', 'linked', 'remote', '2fa', 'disabled', 'blocked'] as const;
export type SsoError = typeof SSO_ERRORS[number];
export const ssoErrorCode = (e: string): SsoError => ((SSO_ERRORS as readonly string[]).includes(e) ? e as SsoError : 'state');
