#!/usr/bin/env node
// Slår på förmågan Push Notifications (PUSH_NOTIFICATIONS) för app-id:t net.braxhn.tv via App Store Connect API, så
// att App Store-profilen som släppflödet (.github/workflows/apple-release.yml) skapar får rätten aps-environment.
// Push-notiserna i iPhone/iPad-appen (apps/apple/Shared/Push.swift) kräver den; utan den skickar Apple inga notiser.
//
// Gör bara tre anrop: hitta app-id:t (GET /v1/bundleIds), läsa dess förmågor (GET …/bundleIdCapabilities) och – om
// push saknas – slå på den (POST /v1/bundleIdCapabilities). Inget annat ändras. Går det inte (nyckeln saknar rätten
// för Certificates, Identifiers & Profiles, eller Apple svarar fel) skrivs en varning med vad ägaren gör för hand, och
// skriptet avslutar ändå med 0: uppladdningen ska inte stoppas av det här steget (exporten med -allowProvisioningUpdates
// kan också slå på förmågan själv).
//
// Miljö: APPSTORE_KEY_ID, APPSTORE_ISSUER_ID och APPSTORE_KEY_PATH (som metadata.mjs). Flagga: --strikt = avsluta med 1 vid fel.
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { makeJwt, loadKey, Fel } from './metadata.mjs';

const APPLE_API = 'https://api.appstoreconnect.apple.com';
const TEST_API_ENV = 'BRAXHN_ASC_TESTSERVER';
export const BUNDLE_ID = 'net.braxhn.tv';
export const CAPABILITY = 'PUSH_NOTIFICATIONS';
// Anropen skriptet får göra – inget annat
const ALLOWED = [['GET', /^\/v1\/bundleIds$/], ['GET', /^\/v1\/bundleIds\/[\w-]+\/bundleIdCapabilities$/], ['POST', /^\/v1\/bundleIdCapabilities$/]];
export const MANUAL = 'Slå på den för hand: developer.apple.com → Certificates, Identifiers & Profiles → Identifiers → net.braxhn.tv → bocka i Push Notifications → Save.';

function base(env) {
  const t = env[TEST_API_ENV];
  if (!t) return APPLE_API;
  if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(t)) throw new Fel(`${TEST_API_ENV} får bara peka på en testserver på den egna datorn`);
  return t;
}

export async function run({ argv = process.argv.slice(2), env = process.env, log = console.log, fetchImpl = fetch } = {}) {
  const missing = ['APPSTORE_KEY_ID', 'APPSTORE_ISSUER_ID', 'APPSTORE_KEY_PATH'].filter(k => !env[k]);
  if (missing.length) throw new Fel(`Saknas: ${missing.join(', ')}. Lägg in hemligheterna i repots inställningar (se apps/apple/APPSTORE.md).`);
  const key = loadKey(env.APPSTORE_KEY_PATH);
  const root = base(env);
  const request = async (method, p, body) => {
    const bare = p.split('?')[0];
    if (!ALLOWED.some(([m, re]) => m === method && re.test(bare))) throw new Fel(`Stoppat: ${method} ${bare} är inte ett anrop som skriptet får göra.`);
    let res;
    try {
      res = await fetchImpl(root + p, { method, headers: { authorization: `Bearer ${makeJwt({ keyId: env.APPSTORE_KEY_ID, issuerId: env.APPSTORE_ISSUER_ID, privateKey: key })}`,
        ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    } catch { throw new Fel('App Store Connect gick inte att nå.'); }
    const text = await res.text();
    let json = null; try { json = text ? JSON.parse(text) : null; } catch {}
    if (!res.ok) {
      const detail = (json?.errors || []).map(e => [e.title, e.detail].filter(Boolean).join(' – ')).join('; ');
      const tip = res.status === 403 ? 'Nyckeln får inte ändra app-id:n (Certificates, Identifiers & Profiles).' : res.status === 401 ? 'Nyckeln godtogs inte.' : '';
      throw new Fel(`${method} ${bare} gav ${res.status}. ${tip}${detail ? ` (Apple: ${detail})` : ''}`);
    }
    return json;
  };
  const ids = await request('GET', `/v1/bundleIds?filter[identifier]=${encodeURIComponent(BUNDLE_ID)}&limit=20`);
  // filter[identifier] matchar även längre id (net.braxhn.tv.coretests): bara exakt samma
  const bundle = ids?.data?.find(b => b.attributes?.identifier === BUNDLE_ID && b.attributes?.platform !== 'MAC_OS') || ids?.data?.find(b => b.attributes?.identifier === BUNDLE_ID);
  if (!bundle) throw new Fel(`App-id:t ${BUNDLE_ID} finns inte under Identifiers. Skapa det (se apps/apple/APPSTORE.md, steg 2).`);
  const caps = await request('GET', `/v1/bundleIds/${bundle.id}/bundleIdCapabilities?limit=200`);
  if (caps?.data?.some(c => c.attributes?.capabilityType === CAPABILITY)) { log(`Push Notifications är redan påslaget för ${BUNDLE_ID}.`); return { changed: false }; }
  await request('POST', '/v1/bundleIdCapabilities', { data: { type: 'bundleIdCapabilities', attributes: { capabilityType: CAPABILITY, settings: [] },
    relationships: { bundleId: { data: { type: 'bundleIds', id: bundle.id } } } } });
  log(`Push Notifications är nu påslaget för ${BUNDLE_ID}.`);
  return { changed: true };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const strict = process.argv.includes('--strikt');
  run().catch((e) => {
    const msg = `${e instanceof Fel ? e.message : `Oväntat fel: ${e.message}`} ${MANUAL}`;
    console.error(`::${strict ? 'error' : 'warning'}::${msg.replace(/%/g, '%25').replace(/\n/g, '%0A')}`);
    process.exit(strict ? 1 : 0);
  });
}
