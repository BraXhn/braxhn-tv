// App Store-sidan: apps/apple/appstore/metadata.mjs fyller i texter, kategori och skärmbilder via App Store Connect API.
// Skriptet körs mot en låtsad App Store Connect på localhost (BRAXHN_ASC_TESTSERVER). Viktigast: inget anrop går
// till granskning, torrkörning ändrar inget och nyckelns token är rätt signerad.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { makeJwt, validate, assertAllowed, FORBIDDEN, LIMITS } from '../apps/apple/appstore/metadata.mjs';

const REPO = path.join(import.meta.dirname, '..');
const SCRIPT = path.join(REPO, 'apps', 'apple', 'appstore', 'metadata.mjs');
const META = JSON.parse(fs.readFileSync(path.join(REPO, 'apps', 'apple', 'appstore', 'metadata.json'), 'utf8'));
const VERSION = JSON.parse(fs.readFileSync(path.join(REPO, 'package.json'), 'utf8')).version;
const WF = fs.readFileSync(path.join(REPO, '.github', 'workflows', 'appstore-metadata.yml'), 'utf8');
const MD = fs.readFileSync(path.join(REPO, 'apps', 'apple', 'APPSTORE.md'), 'utf8');

const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'asc-'));
const KEYFILE = path.join(TMP, 'AuthKey_TEST.p8');
fs.writeFileSync(KEYFILE, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });

/** Kontrollerar en token: huvud, anspråk och signatur. Returnerar felet som text, eller null. */
function checkJwt(tok) {
  const [h, b, s] = (tok || '').split('.');
  if (!s) return 'ingen token';
  const head = JSON.parse(Buffer.from(h, 'base64url')), body = JSON.parse(Buffer.from(b, 'base64url'));
  if (head.alg !== 'ES256' || head.kid !== 'KEY123' || head.typ !== 'JWT') return 'fel huvud ' + JSON.stringify(head);
  if (body.iss !== 'ISSUER-1' || body.aud !== 'appstoreconnect-v1') return 'fel anspråk ' + JSON.stringify(body);
  const now = Math.floor(Date.now() / 1000);
  if (body.exp - body.iat > 20 * 60 || body.exp <= now || body.iat > now + 5) return 'fel giltighetstid';
  const ok = crypto.verify('sha256', Buffer.from(`${h}.${b}`), { key: publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(s, 'base64url'));
  return ok ? null : 'signaturen stämmer inte';
}

// ---- Låtsad App Store Connect ----
let server, BASE, state, calls;
function reset({ versions, enUS = false, enInfo = false } = {}) {
  calls = [];
  state = {
    apps: [{ type: 'apps', id: 'APP1', attributes: { bundleId: 'net.braxhn.tv' } }],
    appInfos: [
      { type: 'appInfos', id: 'INFO-LIVE', attributes: { state: 'READY_FOR_DISTRIBUTION' }, relationships: { primaryCategory: { data: null } } },
      { type: 'appInfos', id: 'INFO1', attributes: { state: 'PREPARE_FOR_SUBMISSION' }, relationships: { primaryCategory: { data: null }, secondaryCategory: { data: null } } },
    ],
    infoLocs: [{ type: 'appInfoLocalizations', id: 'IL-SV', attributes: { locale: 'sv', name: 'BraXhn TV', subtitle: null, privacyPolicyUrl: null } },
      ...(enInfo ? [{ type: 'appInfoLocalizations', id: 'IL-EN', attributes: { locale: 'en-US', ...Object.fromEntries(['name', 'subtitle', 'privacyPolicyUrl'].map(k => [k, META.localizations['en-US'][k]])) } }] : [])],
    versions: versions ?? [
      { type: 'appStoreVersions', id: 'V-IOS', attributes: { platform: 'IOS', versionString: '1.0', appVersionState: 'PREPARE_FOR_SUBMISSION', copyright: null } },
    ],
    vlocs: { 'V-IOS': [{ type: 'appStoreVersionLocalizations', id: 'VL-IOS-SV', attributes: { locale: 'sv', description: null, keywords: null } },
      ...(enUS ? [{ type: 'appStoreVersionLocalizations', id: 'VL-IOS-EN', attributes: { locale: 'en-US' } }] : [])] },
    sets: {}, shots: {}, uploads: [],
  };
}
let nextId = 1;
const send = (res, status, json) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(json === undefined ? '' : JSON.stringify(json)); };

async function handle(req, res) {
  const chunks = []; for await (const c of req) chunks.push(c);
  const raw = Buffer.concat(chunks);
  const url = new URL(req.url, 'http://x'), p = url.pathname, m = req.method;
  if (p.startsWith('/upload/')) { // Apples lagring: ingen token här
    calls.push({ method: m, path: p, auth: req.headers.authorization || null });
    state.uploads.push({ id: p.split('/')[2], offset: Number(url.searchParams.get('o')), bytes: raw });
    return send(res, 200);
  }
  const body = raw.length ? JSON.parse(raw) : null;
  const jwtErr = checkJwt((req.headers.authorization || '').replace(/^Bearer /, ''));
  calls.push({ method: m, path: p, query: url.search, body, jwtErr });
  if (jwtErr) return send(res, 401, { errors: [{ status: '401', title: 'NOT_AUTHORIZED', detail: jwtErr }] });
  let r;
  if (m === 'GET' && p === '/v1/apps') return send(res, 200, { data: state.apps.filter(a => a.attributes.bundleId === url.searchParams.get('filter[bundleId]')) });
  if (m === 'GET' && p === '/v1/apps/APP1/appInfos') return send(res, 200, { data: state.appInfos });
  if (m === 'GET' && p === '/v1/appInfos/INFO1/appInfoLocalizations') return send(res, 200, { data: state.infoLocs });
  if (m === 'GET' && p === '/v1/apps/APP1/appStoreVersions') return send(res, 200, { data: state.versions.filter(v => v.attributes.platform === url.searchParams.get('filter[platform]')) });
  if (m === 'GET' && (r = p.match(/^\/v1\/appStoreVersions\/([\w-]+)\/appStoreVersionLocalizations$/))) return send(res, 200, { data: state.vlocs[r[1]] || [] });
  if (m === 'GET' && (r = p.match(/^\/v1\/appStoreVersionLocalizations\/([\w-]+)\/appScreenshotSets$/))) return send(res, 200, { data: Object.values(state.sets).filter(s => s.loc === r[1]).map(s => s.json) });
  if (m === 'GET' && (r = p.match(/^\/v1\/appScreenshotSets\/([\w-]+)\/appScreenshots$/))) return send(res, 200, { data: Object.values(state.shots).filter(s => s.set === r[1]).map(s => s.json) });
  if (m === 'PATCH' && (r = p.match(/^\/v1\/(\w+)\/([\w-]+)$/))) return send(res, 200, { data: { type: r[1], id: r[2], attributes: body.data.attributes || {} } });
  if (m === 'POST' && p === '/v1/appStoreVersions') {
    const v = { type: 'appStoreVersions', id: `V-NEW-${nextId++}`, attributes: { ...body.data.attributes, appVersionState: 'PREPARE_FOR_SUBMISSION' } };
    state.versions.push(v); state.vlocs[v.id] = [{ type: 'appStoreVersionLocalizations', id: `VL-${v.id}-SV`, attributes: { locale: 'sv' } }];
    return send(res, 201, { data: v });
  }
  if (m === 'POST' && (p === '/v1/appStoreVersionLocalizations' || p === '/v1/appInfoLocalizations')) return send(res, 201, { data: { type: p.split('/')[2], id: `L-${nextId++}`, attributes: body.data.attributes } });
  if (m === 'POST' && p === '/v1/appScreenshotSets') {
    const id = `SET-${nextId++}`; state.sets[id] = { loc: body.data.relationships.appStoreVersionLocalization.data.id, json: { type: 'appScreenshotSets', id, attributes: body.data.attributes } };
    return send(res, 201, { data: state.sets[id].json });
  }
  if (m === 'POST' && p === '/v1/appScreenshots') {
    const id = `SHOT-${nextId++}`, size = body.data.attributes.fileSize, half = Math.ceil(size / 2);
    const ops = [[0, half], [half, size - half]].map(([offset, length]) => ({ method: 'PUT', url: `${BASE}/upload/${id}?o=${offset}`, offset, length, requestHeaders: [{ name: 'Content-Type', value: 'image/png' }] }));
    state.shots[id] = { set: body.data.relationships.appScreenshotSet.data.id, json: { type: 'appScreenshots', id, attributes: { ...body.data.attributes, uploadOperations: ops } } };
    return send(res, 201, { data: state.shots[id].json });
  }
  if (m === 'DELETE' && (r = p.match(/^\/v1\/appScreenshots\/([\w-]+)$/))) { delete state.shots[r[1]]; return send(res, 204); }
  return send(res, 404, { errors: [{ status: '404', title: 'NOT_FOUND', detail: `${m} ${p}` }] });
}

before(async () => {
  server = http.createServer((q, s) => handle(q, s).catch(e => send(s, 500, { errors: [{ detail: e.message }] })));
  await new Promise(ok => server.listen(0, '127.0.0.1', ok));
  BASE = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server.close(); fs.rmSync(TMP, { recursive: true, force: true }); });

function runScript(args = [], extraEnv = {}) {
  const env = { PATH: process.env.PATH, BRAXHN_ASC_TESTSERVER: BASE, APPSTORE_KEY_ID: 'KEY123', APPSTORE_ISSUER_ID: 'ISSUER-1', APPSTORE_KEY_PATH: KEYFILE, ...extraEnv };
  return new Promise(ok => execFile(process.execPath, [SCRIPT, ...args], { env, timeout: 30000 }, (err, stdout, stderr) => ok({ code: err ? err.code : 0, stdout, stderr })));
}
const writes = () => calls.filter(c => c.method !== 'GET' && !c.path.startsWith('/upload/'));
const noReview = () => { for (const c of calls) assert.doesNotMatch(c.path, FORBIDDEN, `anrop till ${c.path}`); };

test('JWT: ES256-huvud, rätt anspråk, högst 20 minuter, signaturen går att verifiera med den publika nyckeln', () => {
  const tok = makeJwt({ keyId: 'KEY123', issuerId: 'ISSUER-1', privateKey });
  assert.equal(checkJwt(tok), null);
  const [, b] = tok.split('.');
  const body = JSON.parse(Buffer.from(b, 'base64url'));
  assert.ok(body.exp - body.iat <= 1200);
  assert.throws(() => makeJwt({ keyId: 'K', issuerId: 'I', privateKey, ttlSec: 21 * 60 }), /20 minuter/);
  // Signaturen är 64 byte (r||s), inte DER
  assert.equal(Buffer.from(tok.split('.')[2], 'base64url').length, 64);
});

test('vägrar granskning, pris, tillgänglighet och åldersgräns – även om koden skulle försöka', () => {
  for (const [m, p] of [['POST', '/v1/reviewSubmissions'], ['POST', '/v1/reviewSubmissionItems'], ['POST', '/v1/appStoreVersionSubmissions'],
    ['GET', '/v1/apps/APP1/reviewSubmissions'], ['POST', '/v1/appStoreVersionReleaseRequests'], ['PATCH', '/v1/ageRatingDeclarations/X'],
    ['POST', '/v1/appPriceSchedules'], ['POST', '/v1/appAvailabilities'], ['PATCH', '/v1/apps/APP1'], ['DELETE', '/v1/appStoreVersions/V1'],
    ['PATCH', '/v1/appStoreReviewDetails/X'], ['POST', '/v1/appStoreVersionPhasedReleases']])
    assert.throws(() => assertAllowed(m, p), /Stoppat/, `${m} ${p}`);
  for (const [m, p] of [['PATCH', '/v1/appStoreVersions/V1'], ['POST', '/v1/appStoreVersionLocalizations'], ['PATCH', '/v1/appInfos/I'], ['GET', '/v1/apps?filter[bundleId]=x']])
    assert.doesNotThrow(() => assertAllowed(m, p));
  // Ingen granskningsadress står ens i skriptet
  assert.doesNotMatch(fs.readFileSync(SCRIPT, 'utf8').replace(/^.*(FORBIDDEN|WRITE_OK|\/\/).*$/gm, ''), /reviewSubmission|appStoreVersionSubmission/);
});

test('fyller i: ändrar versionsnummer och copyright, texter, kategori och skapar en-US', async () => {
  reset();
  const r = await runScript(['--plattform=iOS']);
  assert.equal(r.code, 0, r.stderr + r.stdout);
  assert.ok(calls.every(c => !c.jwtErr), 'varje anrop har en giltig token');
  noReview();
  const w = writes();
  const find = (m, p) => w.filter(c => c.method === m && c.path === p);
  // Kategorier
  const cat = find('PATCH', '/v1/appInfos/INFO1');
  assert.equal(cat.length, 1);
  assert.equal(cat[0].body.data.relationships.primaryCategory.data.id, 'ENTERTAINMENT');
  assert.equal(cat[0].body.data.relationships.primaryCategory.data.type, 'appCategories');
  assert.equal(find('PATCH', '/v1/appInfos/INFO-LIVE').length, 0, 'den släppta appinformationen rörs inte');
  // Namn/undertitel/integritets-URL: svenska ändras, engelska skapas
  const sv = find('PATCH', '/v1/appInfoLocalizations/IL-SV')[0].body.data.attributes;
  assert.deepEqual(sv, { subtitle: META.localizations.sv.subtitle, privacyPolicyUrl: META.localizations.sv.privacyPolicyUrl }, 'namnet stämde redan');
  const en = find('POST', '/v1/appInfoLocalizations')[0].body.data;
  assert.equal(en.attributes.locale, 'en-US'); assert.equal(en.attributes.name, 'BraXhn TV');
  assert.equal(en.relationships.appInfo.data.id, 'INFO1');
  // Versionen: 1.0 → versionen i package.json, copyright
  assert.deepEqual(find('PATCH', '/v1/appStoreVersions/V-IOS')[0].body.data.attributes, { versionString: VERSION, copyright: '2026 BraXhn' });
  // Versionens texter
  const vsv = find('PATCH', '/v1/appStoreVersionLocalizations/VL-IOS-SV')[0].body.data.attributes;
  assert.equal(vsv.description, META.localizations.sv.description);
  assert.equal(vsv.keywords, META.localizations.sv.keywords);
  assert.equal(vsv.supportUrl, 'https://github.com/BraXhn/braxhn-tv/issues');
  assert.equal(vsv.promotionalText, META.localizations.sv.promotionalText);
  const ven = find('POST', '/v1/appStoreVersionLocalizations')[0].body.data;
  assert.equal(ven.attributes.locale, 'en-US'); assert.equal(ven.attributes.keywords, META.localizations['en-US'].keywords);
  assert.equal(ven.relationships.appStoreVersion.data.id, 'V-IOS');
  // Bara iOS valdes: tvOS rörs inte
  assert.ok(!calls.some(c => c.query?.includes('TV_OS')));
  assert.match(r.stdout, /Inget har skickats till granskning/);
});

test('skapar en saknad version för Apple TV, och låter det som redan stämmer vara', async () => {
  reset({ enUS: true, enInfo: true });
  const r = await runScript([]);
  assert.equal(r.code, 0, r.stderr + r.stdout);
  noReview();
  const created = writes().filter(c => c.method === 'POST' && c.path === '/v1/appStoreVersions');
  assert.equal(created.length, 1);
  assert.deepEqual(created[0].body.data.attributes, { platform: 'TV_OS', versionString: VERSION, copyright: '2026 BraXhn' });
  assert.equal(created[0].body.data.relationships.app.data.id, 'APP1');
  // Den nya versionens svenska fylls i och en-US skapas
  const newId = state.versions.find(v => v.attributes.platform === 'TV_OS').id;
  assert.ok(writes().some(c => c.method === 'PATCH' && c.path === `/v1/appStoreVersionLocalizations/VL-${newId}-SV`));
  assert.ok(writes().some(c => c.method === 'POST' && c.path === '/v1/appStoreVersionLocalizations' && c.body.data.relationships.appStoreVersion.data.id === newId));
  assert.ok(!writes().some(c => c.path === '/v1/appInfoLocalizations'), 'en-US fanns redan och stämde');
});

test('stoppar om versionen redan är inskickad, och säger vad ägaren ska göra', async () => {
  reset({ versions: [{ type: 'appStoreVersions', id: 'V-OLD', attributes: { platform: 'IOS', versionString: VERSION, appVersionState: 'WAITING_FOR_REVIEW' } }] });
  const r = await runScript(['--plattform=iOS']);
  assert.equal(r.code, 1);
  assert.match(r.stderr, /Höj versionen i package\.json/);
  assert.ok(!writes().some(c => c.path.startsWith('/v1/appStoreVersions')));
});

test('torrkörning: bara läsande anrop, skriver ut vad som skulle ändras', async () => {
  reset({ versions: [] });
  const r = await runScript(['--torr']);
  assert.equal(r.code, 0, r.stderr + r.stdout);
  assert.deepEqual(writes(), [], 'torrkörningen gjorde ändrande anrop');
  assert.ok(calls.every(c => c.method === 'GET'));
  noReview();
  assert.match(r.stdout, /TORRKÖRNING/);
  assert.match(r.stdout, /Skulle ändra kategori: ENTERTAINMENT/);
  assert.match(r.stdout, /Skulle \[iOS\] skapa version/);
  assert.match(r.stdout, /Skulle \[tvOS\] skapa version/);
  assert.match(r.stdout, /torr: nej/);
});

test('skärmbilder: reservation, uppladdning i delar utan token, commit med md5', async () => {
  reset({ enUS: true, enInfo: true });
  const dir = path.join(TMP, 'bilder');
  fs.mkdirSync(path.join(dir, 'sv', 'APP_IPHONE_67'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'APP_APPLE_TV', 'en-US'), { recursive: true });
  const png = crypto.randomBytes(1001);
  fs.writeFileSync(path.join(dir, 'sv', 'APP_IPHONE_67', '01.png'), png);
  fs.writeFileSync(path.join(dir, 'APP_APPLE_TV', 'en-US', '01.png'), crypto.randomBytes(500));
  const r = await runScript([`--skarmbilder=${dir}`]);
  assert.equal(r.code, 0, r.stderr + r.stdout);
  noReview();
  const sets = writes().filter(c => c.path === '/v1/appScreenshotSets').map(c => c.body.data.attributes.screenshotDisplayType).sort();
  assert.deepEqual(sets, ['APP_APPLE_TV', 'APP_IPHONE_67']);
  const iphoneShot = Object.entries(state.shots).find(([, s]) => s.json.attributes.fileName === '01.png' && s.json.attributes.fileSize === 1001)[0];
  const parts = state.uploads.filter(u => u.id === iphoneShot).sort((a, b) => a.offset - b.offset);
  assert.equal(parts.length, 2);
  assert.ok(Buffer.concat(parts.map(p => p.bytes)).equals(png));
  assert.ok(calls.filter(c => c.path.startsWith('/upload/')).every(c => c.auth === null), 'nyckelns token får inte skickas till lagringen');
  const commit = writes().find(c => c.method === 'PATCH' && c.path === `/v1/appScreenshots/${iphoneShot}`).body.data.attributes;
  assert.deepEqual(commit, { uploaded: true, sourceFileChecksum: crypto.createHash('md5').update(png).digest('hex') });
  // Torrkörning med samma mapp laddar inte upp något
  calls = [];
  const torr = await runScript(['--torr', `--skarmbilder=${dir}`]);
  assert.equal(torr.code, 0, torr.stderr);
  assert.deepEqual(writes(), []); assert.ok(!calls.some(c => c.path.startsWith('/upload/')));
});

test('fel nyckel: svensk förklaring, nyckeln skrivs aldrig ut', async () => {
  reset();
  const bad = path.join(TMP, 'trasig.p8');
  fs.writeFileSync(bad, '-----BEGIN PRIVATE KEY-----\nHEMLIGT\n-----END PRIVATE KEY-----\n');
  const r = await runScript([], { APPSTORE_KEY_PATH: bad });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /Klistra in hela AuthKey/);
  assert.doesNotMatch(r.stdout + r.stderr, /HEMLIGT/);
  // Fel utfärdar-id: Apple svarar 401, skriptet säger vilka hemligheter som ska kontrolleras och visar inte token
  const r2 = await runScript([], { APPSTORE_ISSUER_ID: 'FEL' });
  assert.equal(r2.code, 1);
  assert.match(r2.stderr, /Kontrollera APPSTORE_KEY_ID, APPSTORE_ISSUER_ID och APPSTORE_KEY_P8/);
  assert.doesNotMatch(r2.stdout + r2.stderr, /eyJ/);
  // Testservern får bara vara localhost
  const r3 = await runScript([], { BRAXHN_ASC_TESTSERVER: 'https://example.com' });
  assert.equal(r3.code, 1); assert.match(r3.stderr, /egna datorn/);
});

test('metadata.json: inom Apples gränser, inga andra appars namn i nyckelorden', () => {
  assert.deepEqual(validate(META), []);
  assert.deepEqual(Object.keys(META.localizations).sort(), ['en-US', 'sv']);
  for (const l of Object.values(META.localizations)) {
    assert.ok([...l.keywords].length <= LIMITS.keywords && Buffer.byteLength(l.keywords) <= 100, l.keywords);
    assert.doesNotMatch(l.keywords, /plex|jellyfin/i);
    assert.equal(l.supportUrl, 'https://github.com/BraXhn/braxhn-tv/issues');
    assert.equal(l.privacyPolicyUrl, 'https://github.com/BraXhn/braxhn-tv/blob/main/docs/integritet-appar.md');
  }
  assert.equal(META.bundleId, 'net.braxhn.tv'); assert.equal(META.primaryCategory, 'ENTERTAINMENT'); assert.equal(META.copyright, '2026 BraXhn');
  assert.ok(validate({ ...META, localizations: { ...META.localizations, sv: { ...META.localizations.sv, keywords: 'film,plex' } } }).some(e => /plex/.test(e)));
});

test('APPSTORE.md har samma beskrivningar och nyckelord som metadata.json, utan plex/jellyfin', () => {
  // Blockcitatet under rubriken, med radbrytningarna som i App Store: stycken och punkter på egna rader
  const quote = (heading) => {
    const part = MD.slice(MD.indexOf(heading) + heading.length).split(/\n(?=#)/)[0];
    const lines = part.split('\n').filter(l => l.startsWith('>')).map(l => l.replace(/^> ?/, ''));
    let out = '';
    for (const l of lines) {
      if (!l) out += '\n\n';
      else if (!out || out.endsWith('\n')) out += l;
      else out += (l.startsWith('•') ? '\n' : ' ') + l;
    }
    return out.replace(/\n{3,}/g, '\n\n').trim();
  };
  assert.equal(quote('### Beskrivning (svenska)'), META.localizations.sv.description);
  assert.equal(quote('### Description (English)'), META.localizations['en-US'].description);
  assert.ok(MD.includes('`' + META.localizations.sv.keywords + '`'), 'svenska nyckelord');
  assert.ok(MD.includes('`' + META.localizations['en-US'].keywords + '`'), 'engelska nyckelord');
  const kw = MD.split('\n').filter(l => /nyckelord|keywords/i.test(l)).join('\n');
  assert.doesNotMatch(kw, /plex|jellyfin/i);
  assert.match(MD, /appstore-metadata\.yml/);
});

test('workflowet: bara för hand från main, torrt som standard, låsta actions, nyckeln stannar i körningen', () => {
  assert.match(WF, /^on:\n  workflow_dispatch:/m);
  assert.doesNotMatch(WF, /^\s+(push|pull_request|pull_request_target|schedule|workflow_run|repository_dispatch):/m);
  assert.match(WF, /if: github\.ref == 'refs\/heads\/main'/);
  assert.match(WF, /permissions:\n  contents: read\n/);
  assert.match(WF, /torr:[\s\S]*?default: ja/);
  assert.match(WF, /if \[ "\$TORR" = "nej" \]; then flagga=\(\); else flagga=\(--torr\); fi/);
  const release = fs.readFileSync(path.join(REPO, '.github', 'workflows', 'apple-release.yml'), 'utf8');
  const sha = (s, a) => s.match(new RegExp(`uses: ${a}@([0-9a-f]{40})`))?.[1];
  for (const u of WF.matchAll(/uses: (\S+)/g)) assert.match(u[1], /@[0-9a-f]{40}$/, `${u[1]} ska vara låst på commit`);
  assert.equal(sha(WF, 'actions/checkout'), sha(release, 'actions/checkout'));
  assert.doesNotMatch(WF, /echo[^\n]*\$\{?P8\b/);
  assert.doesNotMatch(WF, /run:[^\n]*secrets\./);
  assert.doesNotMatch(WF, /reviewSubmission|submission/i);
  assert.match(WF, /umask 077/);
  assert.match(WF, /\$RUNNER_TEMP\/AuthKey_/);
  assert.match(WF, /if: always\(\)\n\s+run: rm -f "\$RUNNER_TEMP"\/AuthKey_\*\.p8/);
});

test('workflowet: skärmbilderna hämtas bara när en skärmbildskörning anges', () => {
  assert.match(WF, /skarmbilder_kor:[\s\S]*?default: ''/);
  assert.match(WF, /permissions:\n  contents: read\n  actions: read\n/);
  assert.match(WF, /if: inputs\.skarmbilder_kor != ''\n\s+uses: actions\/download-artifact@[0-9a-f]{40}/);
  assert.match(WF, /name: appstore-skarmbilder/);
  assert.match(WF, /if \[ -n "\$KOR" \]; then flagga\+=\(--skarmbilder=/);
});
