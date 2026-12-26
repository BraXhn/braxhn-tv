#!/usr/bin/env node
// Fyller i App Store-sidan för BraXhn TV (iPhone/iPad och Apple TV) från apps/apple/appstore/metadata.json via
// App Store Connect API. Körs av .github/workflows/appstore-metadata.yml, först torrt (--torr), sedan på riktigt.
//
// Ändrar bara: versionen (versionsnummer och copyright), namn, undertitel och integritets-URL, kategorier,
// beskrivning, nyckelord, kampanjtext, support- och marknadsförings-URL, och (med --skarmbilder) skärmbilder.
// Skickar ALDRIG något till Apples granskning och rör inte pris, tillgänglighet eller åldersgräns: det gör ägaren
// för hand i App Store Connect. request() vägrar andra skrivande anrop än de som står i WRITE_OK.
//
// Miljö: APPSTORE_KEY_ID, APPSTORE_ISSUER_ID och APPSTORE_KEY_PATH (sökväg till .p8-filen; nyckeln själv läses
// bara från filen och skrivs aldrig ut).
// Flaggor: --torr (visa vad som skulle ändras, inga ändrande anrop), --plattform=iOS|tvOS|båda,
//          --skarmbilder=<mapp> (undermappar <språk>/<enhetstyp>/*.png, t.ex. sv/APP_IPHONE_67/01.png).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const HERE = import.meta.dirname;
const APPLE_API = 'https://api.appstoreconnect.apple.com';
// Bara för testerna: en låtsad App Store Connect på den egna datorn. Annat än localhost vägras, så att nyckelns
// token aldrig kan skickas till en annan server via en miljövariabel.
const TEST_API_ENV = 'BRAXHN_ASC_TESTSERVER';

export const LIMITS = { name: 30, subtitle: 30, promotionalText: 170, description: 4000, keywords: 100 };
// Andra appars och tjänsters namn får inte stå i nyckelorden (Apples regel 2.3.7)
export const FOREIGN_NAMES = ['plex', 'jellyfin', 'emby', 'infuse', 'kodi', 'netflix', 'spotify', 'vlc', 'youtube',
  'hbo', 'viaplay', 'svt', 'disney', 'audible', 'storytel', 'apple tv+'];
// Versionslägen där texterna går att ändra (inget av dem betyder att något skickats in)
const EDITABLE = new Set(['PREPARE_FOR_SUBMISSION', 'DEVELOPER_REJECTED', 'REJECTED', 'METADATA_REJECTED', 'INVALID_BINARY']);
const PLATFORM_NAME = { IOS: 'iOS', TV_OS: 'tvOS' };
// Enhetstyper för skärmbilder och vilken plattforms version de hör till
export const DISPLAY_TYPES = { APP_IPHONE_67: 'IOS', APP_IPHONE_65: 'IOS', APP_IPAD_PRO_3GEN_129: 'IOS', APP_IPAD_PRO_129: 'IOS', APP_APPLE_TV: 'TV_OS' };

// Skrivande anrop som skriptet får göra – inget annat. Granskning, pris, tillgänglighet och åldersgräns saknas med flit.
const WRITE_OK = [
  ['POST', /^\/v1\/appStoreVersions$/], ['PATCH', /^\/v1\/appStoreVersions\/[\w-]+$/],
  ['POST', /^\/v1\/appStoreVersionLocalizations$/], ['PATCH', /^\/v1\/appStoreVersionLocalizations\/[\w-]+$/],
  ['PATCH', /^\/v1\/appInfos\/[\w-]+$/],
  ['POST', /^\/v1\/appInfoLocalizations$/], ['PATCH', /^\/v1\/appInfoLocalizations\/[\w-]+$/],
  ['POST', /^\/v1\/appScreenshotSets$/],
  ['POST', /^\/v1\/appScreenshots$/], ['PATCH', /^\/v1\/appScreenshots\/[\w-]+$/], ['DELETE', /^\/v1\/appScreenshots\/[\w-]+$/],
];
// Det här får aldrig anropas, inte ens för att läsa
export const FORBIDDEN = /submission|review|release|price|availabilit|ageRating|phased|preOrder|territor/i;

export class Fel extends Error {}

/** Är anropet tillåtet? Kastar annars (används av request() och testerna) */
export function assertAllowed(method, p) {
  const bare = p.split('?')[0];
  if (FORBIDDEN.test(bare)) throw new Fel(`Stoppat: ${method} ${bare} kan skicka appen till granskning eller ändra pris/tillgänglighet. Det gör du själv i App Store Connect.`);
  if (method === 'GET') return;
  if (!WRITE_OK.some(([m, re]) => m === method && re.test(bare))) throw new Fel(`Stoppat: ${method} ${bare} är inte ett anrop som skriptet får göra.`);
}

/** Samma språk? Apple kallar svenska "sv"; "sv-SE" i en mappnamn räknas som samma. */
export const sameLocale = (a, b) => a.toLowerCase() === b.toLowerCase() || a.split('-')[0].toLowerCase() === 'sv' && b.split('-')[0].toLowerCase() === 'sv';

/** Kontrollerar metadata.json före alla anrop; returnerar en lista med fel på svenska */
export function validate(meta) {
  const bad = [];
  if (!/^[\w.-]+$/.test(meta.bundleId || '')) bad.push('bundleId saknas');
  if (!meta.localizations?.[meta.primaryLocale]) bad.push(`primaryLocale (${meta.primaryLocale}) saknas under localizations`);
  for (const [loc, l] of Object.entries(meta.localizations || {})) {
    for (const k of ['name', 'description', 'keywords', 'supportUrl', 'privacyPolicyUrl']) if (!l[k]) bad.push(`${loc}: ${k} saknas`);
    for (const [k, max] of Object.entries(LIMITS)) if (l[k] && [...l[k]].length > max) bad.push(`${loc}: ${k} har ${[...l[k]].length} tecken, högst ${max} går`);
    if (l.keywords && Buffer.byteLength(l.keywords) > LIMITS.keywords) bad.push(`${loc}: nyckelorden är ${Buffer.byteLength(l.keywords)} byte, korta dem till högst ${LIMITS.keywords}`);
    const words = (l.keywords || '').toLowerCase().split(',').map(w => w.trim());
    for (const n of FOREIGN_NAMES) if (words.some(w => w.includes(n))) bad.push(`${loc}: nyckelorden får inte innehålla andra appars namn (${n})`);
    for (const k of ['supportUrl', 'marketingUrl', 'privacyPolicyUrl']) if (l[k] && !/^https:\/\/\S+$/.test(l[k])) bad.push(`${loc}: ${k} ska börja med https://`);
  }
  return bad;
}

const b64u = (b) => Buffer.from(b).toString('base64url');
/** JWT för App Store Connect: ES256, aud appstoreconnect-v1, giltig i högst 20 minuter */
export function makeJwt({ keyId, issuerId, privateKey, now = Date.now(), ttlSec = 15 * 60 }) {
  if (ttlSec > 20 * 60) throw new Fel('En App Store Connect-token får gälla i högst 20 minuter');
  const iat = Math.floor(now / 1000);
  const head = b64u(JSON.stringify({ alg: 'ES256', kid: keyId, typ: 'JWT' }));
  const body = b64u(JSON.stringify({ iss: issuerId, iat, exp: iat + ttlSec, aud: 'appstoreconnect-v1' }));
  const sig = crypto.sign('sha256', Buffer.from(`${head}.${body}`), { key: privateKey, dsaEncoding: 'ieee-p1363' });
  return `${head}.${body}.${b64u(sig)}`;
}

/** Läser .p8-nyckeln. Felmeddelandet innehåller aldrig nyckeln. */
export function loadKey(file) {
  let pem;
  try { pem = fs.readFileSync(file, 'utf8'); } catch { throw new Fel('Nyckelfilen saknas. Lägg in APPSTORE_KEY_P8 i repots hemligheter (se apps/apple/APPSTORE.md).'); }
  let key;
  try { key = crypto.createPrivateKey(pem); } catch { key = null; }
  if (!key || key.asymmetricKeyType !== 'ec' || key.asymmetricKeyDetails?.namedCurve !== 'prime256v1')
    throw new Fel('APPSTORE_KEY_P8 är ingen giltig App Store Connect-nyckel. Klistra in hela AuthKey_<id>.p8, med raderna BEGIN PRIVATE KEY och END PRIVATE KEY, och spara hemligheten igen.');
  return key;
}

function apiBase(env) {
  const t = env[TEST_API_ENV];
  if (!t) return APPLE_API;
  if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(t)) throw new Fel(`${TEST_API_ENV} får bara peka på en testserver på den egna datorn`);
  return t;
}

/** Svenskt råd för ett felsvar från Apple */
function advice(status, errors) {
  const detail = (errors || []).map(e => [e.title, e.detail, e.source?.pointer].filter(Boolean).join(' – ')).join('; ');
  const tip = status === 401 ? 'Nyckeln godtogs inte. Kontrollera APPSTORE_KEY_ID, APPSTORE_ISSUER_ID och APPSTORE_KEY_P8 i repots hemligheter, och att nyckeln inte är återkallad.'
    : status === 403 ? 'Nyckeln får inte göra det här. Skapa en teamnyckel med rollen App Manager (App Store Connect → Användare och åtkomst → Integrationer).'
    : status === 409 ? 'Apple godtog inte ett värde. Rätta fältet i apps/apple/appstore/metadata.json, eller ändra det i App Store Connect om versionen är låst.'
    : status === 429 ? 'Apple begränsar antalet anrop just nu. Vänta en stund och kör igen.'
    : status >= 500 ? 'App Store Connect svarar inte som det ska. Försök igen om en stund.'
    : 'Kontrollera appen i App Store Connect och kör igen.';
  return `${tip}${detail ? ` (Apple: ${detail})` : ''}`;
}

export function createClient({ env = process.env, keyId, issuerId, privateKey, dry, fetchImpl = fetch }) {
  const base = apiBase(env);
  let token = null, tokenUntil = 0;
  const auth = () => {
    if (Date.now() > tokenUntil) { token = makeJwt({ keyId, issuerId, privateKey }); tokenUntil = Date.now() + 10 * 60 * 1000; }
    return token;
  };
  async function request(method, p, body) {
    assertAllowed(method, p);
    if (dry && method !== 'GET') throw new Fel(`Torrkörning: ${method} ${p} skulle ha gjorts`); // ska aldrig nås
    for (let attempt = 0; ; attempt++) {
      let res;
      try {
        res = await fetchImpl(base + p, { method, headers: { authorization: `Bearer ${auth()}`, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
      } catch {
        throw new Fel('App Store Connect gick inte att nå. Försök igen om en stund.');
      }
      if ((res.status === 429 || res.status >= 500 && method === 'GET') && attempt < 3) { await new Promise(r => setTimeout(r, 2000 * (attempt + 1))); continue; }
      const text = await res.text();
      const json = text ? (() => { try { return JSON.parse(text); } catch { return null; } })() : null;
      if (!res.ok) throw new Fel(`${method} ${p.split('?')[0]} gav ${res.status}. ${advice(res.status, json?.errors)}`);
      return json;
    }
  }
  return { request, base };
}

/** Skillnaden mellan önskat och nuvarande: bara fält som ska ändras */
function diff(want, have = {}) {
  const out = {};
  for (const [k, v] of Object.entries(want)) if (v !== undefined && v !== null && v !== '' && (have[k] ?? '') !== v) out[k] = v;
  return out;
}
const fieldName = { name: 'namn', subtitle: 'undertitel', privacyPolicyUrl: 'integritets-URL', description: 'beskrivning', keywords: 'nyckelord',
  promotionalText: 'kampanjtext', supportUrl: 'support-URL', marketingUrl: 'marknadsförings-URL', copyright: 'copyright', versionString: 'versionsnummer' };
const names = (o) => Object.keys(o).map(k => fieldName[k] || k).join(', ');
const pick = (o, keys) => Object.fromEntries(keys.map(k => [k, o[k]]));
const INFO_FIELDS = ['name', 'subtitle', 'privacyPolicyUrl'];
const VERSION_FIELDS = ['description', 'keywords', 'promotionalText', 'supportUrl', 'marketingUrl'];

/** Hittar skärmbilderna i mappen: <språk>/<enhetstyp>/*.png (eller <enhetstyp>/<språk>/) */
export function findScreenshots(dir, meta) {
  if (!fs.existsSync(dir)) throw new Fel(`Mappen med skärmbilder (${dir}) finns inte`);
  const out = [];
  const locales = Object.keys(meta.localizations);
  const sub = (d) => fs.readdirSync(d, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name);
  for (const a of sub(dir)) for (const b of sub(path.join(dir, a))) {
    const [type, loc] = DISPLAY_TYPES[a] ? [a, b] : [b, a];
    const locale = locales.find(l => sameLocale(l, loc));
    if (!DISPLAY_TYPES[type] || !locale) { console.log(`Hoppar över ${a}/${b}: okänd enhetstyp eller språk`); continue; }
    const files = fs.readdirSync(path.join(dir, a, b)).filter(f => /\.(png|jpe?g)$/i.test(f)).sort();
    if (files.length > 10) throw new Fel(`${a}/${b} har ${files.length} skärmbilder; högst 10 går per enhet och språk`);
    if (files.length) out.push({ type, locale, platform: DISPLAY_TYPES[type], files: files.map(f => path.join(dir, a, b, f)) });
  }
  return out;
}

export async function run({ argv = process.argv.slice(2), env = process.env, log = console.log } = {}) {
  const arg = (n) => argv.find(a => a === `--${n}` || a.startsWith(`--${n}=`));
  const val = (n) => arg(n)?.split('=').slice(1).join('=');
  const dry = !!arg('torr');
  const metaFile = val('metadata') || path.join(HERE, 'metadata.json');
  const meta = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
  const bad = validate(meta);
  if (bad.length) throw new Fel(`Rätta apps/apple/appstore/metadata.json:\n- ${bad.join('\n- ')}`);
  const pv = (val('plattform') || 'båda').toLowerCase();
  const platforms = meta.platforms.filter(p => pv === 'båda' || PLATFORM_NAME[p].toLowerCase() === pv);
  if (!platforms.length) throw new Fel('--plattform ska vara iOS, tvOS eller båda');
  const version = JSON.parse(fs.readFileSync(path.join(HERE, '..', '..', '..', 'package.json'), 'utf8')).version;
  const shotsDir = val('skarmbilder');
  const shots = shotsDir ? findScreenshots(shotsDir, meta) : [];

  const missing = ['APPSTORE_KEY_ID', 'APPSTORE_ISSUER_ID', 'APPSTORE_KEY_PATH'].filter(k => !env[k]);
  if (missing.length) throw new Fel(`Saknas: ${missing.join(', ')}. Lägg in hemligheterna i repots inställningar (se apps/apple/APPSTORE.md).`);
  const { request } = createClient({ env, keyId: env.APPSTORE_KEY_ID, issuerId: env.APPSTORE_ISSUER_ID, privateKey: loadKey(env.APPSTORE_KEY_PATH), dry });

  let changes = 0;
  // Varje ändring går hit: i torrkörning skrivs den bara ut
  const change = async (text, fn) => { changes++; log(`${dry ? 'Skulle ' : ''}${text}`); return dry ? null : fn(); };
  log(`${dry ? 'TORRKÖRNING – inget ändras. ' : ''}App ${meta.bundleId}, version ${version}`);

  const apps = await request('GET', `/v1/apps?filter[bundleId]=${encodeURIComponent(meta.bundleId)}&limit=2`);
  const app = apps?.data?.find(a => a.attributes?.bundleId === meta.bundleId);
  if (!app) throw new Fel(`Appen ${meta.bundleId} finns inte i App Store Connect. Skapa den där (Appar → + → Ny app, se apps/apple/APPSTORE.md) och kör igen.`);

  // Appinformationen (gemensam för iPhone, iPad och Apple TV): kategorier, namn, undertitel, integritets-URL
  const infos = await request('GET', `/v1/apps/${app.id}/appInfos?include=primaryCategory,secondaryCategory&limit=10`);
  const info = infos.data.find(i => EDITABLE.has(i.attributes?.state ?? i.attributes?.appStoreState));
  if (!info) throw new Fel('Appinformationen går inte att ändra just nu (den granskas eller väntar på granskning). Vänta tills granskningen är klar, eller skapa en ny version i App Store Connect.');
  const cat = (r) => info.relationships?.[r]?.data?.id ?? null;
  const rel = {};
  if (meta.primaryCategory && cat('primaryCategory') !== meta.primaryCategory) rel.primaryCategory = { data: { type: 'appCategories', id: meta.primaryCategory } };
  if (meta.secondaryCategory && cat('secondaryCategory') !== meta.secondaryCategory) rel.secondaryCategory = { data: { type: 'appCategories', id: meta.secondaryCategory } };
  if (Object.keys(rel).length) await change(`ändra kategori: ${Object.values(rel).map(r => r.data.id).join(', ')}`,
    () => request('PATCH', `/v1/appInfos/${info.id}`, { data: { type: 'appInfos', id: info.id, relationships: rel } }));
  const infoLocs = (await request('GET', `/v1/appInfos/${info.id}/appInfoLocalizations?limit=50`)).data;
  for (const [loc, l] of Object.entries(meta.localizations)) {
    const have = infoLocs.find(x => sameLocale(x.attributes.locale, loc));
    const want = pick(l, INFO_FIELDS);
    if (!have) await change(`lägga till språket ${loc} (${names(diff(want))})`, () => request('POST', '/v1/appInfoLocalizations',
      { data: { type: 'appInfoLocalizations', attributes: { locale: loc, ...diff(want) }, relationships: { appInfo: { data: { type: 'appInfos', id: info.id } } } } }));
    else { const d = diff(want, have.attributes); if (Object.keys(d).length) await change(`ändra ${names(d)} (${loc})`,
      () => request('PATCH', `/v1/appInfoLocalizations/${have.id}`, { data: { type: 'appInfoLocalizations', id: have.id, attributes: d } })); }
  }

  for (const platform of platforms) {
    const pn = PLATFORM_NAME[platform];
    const pchange = (text, fn) => change(`[${pn}] ${text}`, fn);
    const versions = (await request('GET', `/v1/apps/${app.id}/appStoreVersions?filter[platform]=${platform}&limit=50`)).data;
    const state = (v) => v.attributes.appVersionState ?? v.attributes.appStoreState;
    let v = versions.find(x => EDITABLE.has(state(x)));
    const taken = versions.find(x => x.attributes.versionString === version && !EDITABLE.has(state(x)));
    if (taken) throw new Fel(`${pn}: version ${version} är redan inskickad eller släppt (${state(taken)}). Höj versionen i package.json och ladda upp ett nytt bygge först.`);
    if (!v) {
      const created = await pchange(`skapa version ${version}`, () => request('POST', '/v1/appStoreVersions', { data: { type: 'appStoreVersions',
        attributes: { platform, versionString: version, copyright: meta.copyright }, relationships: { app: { data: { type: 'apps', id: app.id } } } } }));
      if (!created) { // torrkörning: versionen finns inte, så allt nedan skulle skapas
        for (const loc of Object.keys(meta.localizations)) await pchange(`fylla i ${names(diff(pick(meta.localizations[loc], VERSION_FIELDS)))} (${loc})`, () => null);
        continue;
      }
      v = created.data;
    } else {
      const d = diff({ versionString: version, copyright: meta.copyright }, v.attributes);
      if (Object.keys(d).length) await pchange(`ändra ${names(d)} på versionen${d.versionString ? ` (${v.attributes.versionString} → ${version})` : ''}`,
        () => request('PATCH', `/v1/appStoreVersions/${v.id}`, { data: { type: 'appStoreVersions', id: v.id, attributes: d } }));
    }
    const vlocs = (await request('GET', `/v1/appStoreVersions/${v.id}/appStoreVersionLocalizations?limit=50`)).data;
    const locIds = {};
    for (const [loc, l] of Object.entries(meta.localizations)) {
      const have = vlocs.find(x => sameLocale(x.attributes.locale, loc));
      const want = pick(l, VERSION_FIELDS);
      if (!have) {
        const r = await pchange(`lägga till språket ${loc} (${names(diff(want))})`, () => request('POST', '/v1/appStoreVersionLocalizations',
          { data: { type: 'appStoreVersionLocalizations', attributes: { locale: loc, ...diff(want) }, relationships: { appStoreVersion: { data: { type: 'appStoreVersions', id: v.id } } } } }));
        if (r) locIds[loc] = r.data.id;
      } else {
        locIds[loc] = have.id;
        const d = diff(want, have.attributes);
        if (Object.keys(d).length) await pchange(`ändra ${names(d)} (${loc})`,
          () => request('PATCH', `/v1/appStoreVersionLocalizations/${have.id}`, { data: { type: 'appStoreVersionLocalizations', id: have.id, attributes: d } }));
      }
    }
    for (const s of shots.filter(x => x.platform === platform)) {
      const locId = locIds[s.locale];
      if (!locId) { await pchange(`ladda upp ${s.files.length} skärmbilder ${s.type} (${s.locale})`, () => null); continue; }
      await uploadSet({ request, change: pchange, locId, set: s, dry, env });
    }
  }
  log(changes ? (dry ? `${changes} ändringar skulle göras. Kör igen med torr: nej för att spara dem.` : `${changes} ändringar sparade i App Store Connect. Inget har skickats till granskning.`) : 'App Store-sidan stämmer redan, inget att ändra.');
  return { changes };
}

/** Skärmbilder för en enhetstyp och ett språk. Stämmer filerna redan rörs inget, annars byts hela uppsättningen. */
async function uploadSet({ request, change, locId, set, env }) {
  const sets = (await request('GET', `/v1/appStoreVersionLocalizations/${locId}/appScreenshotSets?limit=50`)).data;
  let shotSet = sets.find(x => x.attributes.screenshotDisplayType === set.type);
  const local = set.files.map(f => { const buf = fs.readFileSync(f); return { file: f, name: path.basename(f), buf, md5: crypto.createHash('md5').update(buf).digest('hex') }; });
  let existing = [];
  if (shotSet) existing = (await request('GET', `/v1/appScreenshotSets/${shotSet.id}/appScreenshots?limit=50`)).data;
  const same = existing.length === local.length && local.every((l, i) => existing[i].attributes.fileName === l.name && existing[i].attributes.sourceFileChecksum === l.md5);
  if (same) return;
  await change(`ersätta skärmbilderna ${set.type} (${set.locale}): ${local.map(l => l.name).join(', ')}`, async () => {
    if (!shotSet) shotSet = (await request('POST', '/v1/appScreenshotSets', { data: { type: 'appScreenshotSets', attributes: { screenshotDisplayType: set.type },
      relationships: { appStoreVersionLocalization: { data: { type: 'appStoreVersionLocalizations', id: locId } } } } })).data;
    for (const e of existing) await request('DELETE', `/v1/appScreenshots/${e.id}`);
    for (const l of local) {
      const r = (await request('POST', '/v1/appScreenshots', { data: { type: 'appScreenshots', attributes: { fileName: l.name, fileSize: l.buf.length },
        relationships: { appScreenshotSet: { data: { type: 'appScreenshotSets', id: shotSet.id } } } } })).data;
      for (const op of r.attributes.uploadOperations || []) {
        // Delarna går till Apples lagring med adressen Apple gav; nyckelns token skickas inte dit
        const ok = /^https:\/\//.test(op.url) || env[TEST_API_ENV] && op.url.startsWith(env[TEST_API_ENV] + '/');
        if (!ok) throw new Fel(`Oväntad uppladdningsadress för ${l.name}; avbryter`);
        const headers = Object.fromEntries((op.requestHeaders || []).map(h => [h.name, h.value]).filter(([n]) => n.toLowerCase() !== 'authorization'));
        const res = await fetch(op.url, { method: op.method, headers, body: l.buf.subarray(op.offset, op.offset + op.length) });
        if (!res.ok) throw new Fel(`Uppladdningen av ${l.name} misslyckades (${res.status}). Kör igen; skärmbilder som inte blev klara tas bort då.`);
      }
      await request('PATCH', `/v1/appScreenshots/${r.id}`, { data: { type: 'appScreenshots', id: r.id, attributes: { uploaded: true, sourceFileChecksum: l.md5 } } });
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  run().catch((e) => {
    // ::error:: visas som en ruta i GitHub Actions; radbrytningar måste kodas för att hela meddelandet ska synas
    const msg = e instanceof Fel ? e.message : `Oväntat fel: ${e.message}`;
    console.error(`::error::${msg.replace(/%/g, '%25').replace(/\n/g, '%0A')}`);
    process.exit(1);
  });
}
