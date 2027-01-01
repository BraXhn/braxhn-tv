// Diagnostikpaketets rena delar (inga databas- eller nätberoenden, testas i test/diagnostics.test.js):
//   maskSupport() – tar bort det som inte ska följa med när en användare skickar paketet till supporten: token,
//                   nycklar, lösenord, kakor, e-postadresser, IP-adresser och (om användaren inte valt annat)
//                   fil- och mappnamn under mediamapparna. Bygger på logs.mask() och lägger till mer.
//   tarGz()       – ett vanligt tar-arkiv (ustar) packat med node:zlib – inga npm-beroenden (testat mot systemets
//                   tar; 7-Zip och Windows 11 läser också formatet).
import zlib from 'node:zlib';
import { mask } from './logs.js';

const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const OCTET = '(?:25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)';
const IPV4 = new RegExp(`(?<![\\w.])${OCTET}(?:\\.${OCTET}){3}(?![\\w.]*\\w)`, 'g');
// IPv6: minst tre grupper med kolon. Klockslag (12:34:56) och tidskoder har bara siffror och färre grupper – en
// adress måste ha "::" eller minst fyra grupper med någon bokstav a–f.
const IPV6 = /(?<![\w:.])(?:[0-9a-f]{0,4}:){2,7}[0-9a-f]{0,4}(?:%\w+)?(?![\w:])/gi;
const EMAIL = /[\w.+-]{1,200}@[\w-]+(?:\.[\w-]+)+/g;

/** Privat (hemnät), loopback eller annat – för att supporten ska se vilken sorts adress det var */
function ipKind(ip) {
  const [a, b] = ip.split('.').map(Number);
  if (a === 127 || ip === '0.0.0.0') return null; // loopback och "alla gränssnitt" säger inget om användaren
  if (a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)) return '<lan-ip>';
  if (a === 100 && b >= 64 && b <= 127) return '<vpn-ip>';
  if (a === 169 && b === 254) return '<link-local-ip>';
  return '<ip>';
}

/**
 * Maskerar text för diagnostikpaketet.
 * @param {string} text
 * @param {{ names?: boolean, roots?: string[], words?: [string, string][], hosts?: string[] }} [o] names: behåll fil- och mappnamn;
 *   roots: mediamapparna (bibliotekens mappar och MEDIA_ROOT) – utan names blir allt under dem "<rot>/…";
 *   words: [namn, ersättning] som byts ut utan names (bibliotekens namn – ofta samma som mappen);
 *   hosts: egna domäner (från ownHosts) – blir alltid "<värd>", även med names, med alla underdomäner
 */
export function maskSupport(text, { names = false, roots = [], words = [], hosts = [] } = {}) {
  let s = mask(String(text ?? ''));
  const hs = [...new Set(hosts.filter(h => h && h.includes('.')).map(h => h.toLowerCase()))].sort((a, b) => b.length - a.length);
  if (hs.length) s = s.replace(new RegExp(`(?<![\\w.-])(?:[\\w-]+\\.)*(?:${hs.map(escRe).join('|')})(?![\\w-]|\\.[\\w-])`, 'gi'), '<värd>');
  s = s
    // Token och lösenord i adresser (?t=, Subsonic u/t/s/p, kakan kt) och rubriker
    .replace(/([?&;](?:t|kt|u|p|s|pw|token|access_token|refresh_token|code|state|nonce|api_key|apikey|key|x-plex-token|sig)=)[^&\s"'<>]+/gi, '$1***')
    .replace(/\b(Bearer|Basic|Digest|MediaBrowser|Token)\s+(?!\*\*\*)[^\s"',;]+/g, '$1 ***')
    .replace(/\b(cookie|set-cookie|authorization|x-api-key|x-emby-token|x-mediabrowser-token)(["']?\s*[:=]\s*)[^\n]+/gi, '$1$2***')
    .replace(/\b(lösenord|lösenfras|passphrase|password|passwd|pwd|secret|hemlighet|pin|totp|otp|kt)(["']?\s*[=:]\s*["']?)(?!\*\*\*)[^\s"'&,;]+/gi, '$1$2***')
    // Långa slumpsträngar (sessioner, mediatoken, API-nycklar) som inte står efter ett nyckelord
    .replace(/\b[a-f0-9]{24,}\b/gi, '***')
    .replace(/\b(?=[A-Za-z0-9_-]*\d)(?=[A-Za-z0-9_-]*[A-Za-z])[A-Za-z0-9_-]{32,}\b/g, '***')
    .replace(EMAIL, '***@***')
    .replace(IPV4, (ip) => ipKind(ip) || ip)
    .replace(IPV6, (m) => (m === '::1' || m === '::' || !(m.includes('::') || (m.split(':').length >= 5 && /[a-f]/i.test(m)))) ? m : '<ipv6>');
  if (!names) {
    // Fil- och mappnamn under mediamapparna (längsta roten först, så att /media/Filmer går före /media)
    const rs = [...new Set(roots.filter(r => r && r.length > 1).map(r => r.replace(/\/+$/, '')))].sort((a, b) => b.length - a.length);
    // En gemensam regex: alternativen prövas i ordning, så den längsta roten vinner och inget maskeras två gånger
    if (rs.length) s = s.replace(new RegExp(`(${rs.map(escRe).join('|')})/[^\\n"'|<>]*?(?=["'|<>]|\\s[–-]\\s|:\\s|,\\s|\\s\\[|\\s\\(\\d+(?:[.,]\\d+)?\\s?[a-zA-Z%]+\\)|$)`, 'gm'), '$1/…');
    for (const [w, to] of [...words].filter(([w]) => w && w.trim().length >= 3).sort((a, b) => b[0].length - a[0].length))
      s = s.replace(new RegExp(`(?<![\\p{L}\\p{N}])${escRe(w.trim())}(?![\\p{L}\\p{N}])`, 'giu'), to);
  }
  return s;
}

/** Miljövariablernas värden: hemligheter, egna länkar och id visas bara som "(satt)" */
const SECRET_ENV = /KEY|SECRET|TOKEN|PASS|PASSWORD|PASSPHRASE|CREDENTIAL|COOKIE|PRIVATE|AUTH|EMAIL|CONTACT|CLIENT_ID|DONATE|^PUBLIC_URL$|DOMAIN|^HOSTNAME$|^HOST_HOSTNAME$|^S3_ENDPOINT$|^S3_BUCKET$|^S3_PREFIX$|^NOTIFY_URL$|^NOTIFY_USER$/i;
// Systemets egna variabler som inte säger något om installationen
const SKIP_ENV = /^(PATH|HOME|PWD|OLDPWD|SHLVL|TERM|_|LS_COLORS|NODE_TEST_CONTEXT|NODE_OPTIONS|INIT_CWD|LANGUAGE|LC_\w+|SSH_\w+|DISPLAY|XDG_\w+|npm_\w+|GPG_KEY|YARN_VERSION)$/;
const isIp = (h) => /^\d{1,3}(?:\.\d{1,3}){3}$/.test(h) || h.includes(':');
const LOCAL_HOST = /^(localhost|host\.docker\.internal)$/i;
/** Domänen (de två sista leden) för ett värdnamn – null för IP-adresser, localhost och namn utan punkt */
function domainOf(h) {
  h = String(h || '').replace(/^\[|\]$/g, '').toLowerCase();
  if (!h || isIp(h) || LOCAL_HOST.test(h) || !h.includes('.')) return null;
  return h.split('.').slice(-2).join('.');
}
/** Egna domäner i adresserna (PUBLIC_URL, LOCAL_URL, *_URL, ACME_DOMAIN …): maskeras i hela paketet */
export function ownHosts(values) {
  const out = new Set();
  for (const v of values) for (const part of String(v || '').split(/[\s,]+/)) {
    if (!part) continue;
    let h = part;
    try { h = new URL(/^[a-z][\w+.-]*:\/\//i.test(part) ? part : 'http://' + part).hostname; } catch {}
    const d = domainOf(h);
    if (d) out.add(d);
  }
  return [...out];
}
/** En adress utan eget värdnamn: schema, IP-adressens sort och port finns kvar (det supporten behöver), resten "<värd>" och "/…" */
function maskAddr(u) {
  let x;
  try { x = new URL(u.trim()); } catch { return u.trim() ? '(satt)' : ''; }
  const host = x.hostname.replace(/^\[|\]$/g, '');
  // IP-adresser maskeras som i loggen (<lan-ip>), localhost och containernamn utan punkt (radarr) säger inget om användaren
  const keep = isIp(host) || LOCAL_HOST.test(host) || !host.includes('.');
  const h = keep ? x.host : '<värd>' + (x.port ? ':' + x.port : '');
  return maskSupport(`${x.protocol}//${h}${x.pathname !== '/' || x.search ? '/…' : ''}`, { names: true });
}
// Systemmappar säger inget om användaren och behövs vid felsökning (/dev/dri/renderD128)
const SYSTEM_DIRS = new Set(['dev', 'usr', 'opt', 'etc', 'proc', 'sys', 'lib', 'bin', 'app']);
/** Sökvägar med mer än en nivå blir "/första/…" (/mnt/user/Hemligt → /mnt/…) */
const maskPaths = (v) => v.replace(/(^|[\s=,;])(\/[^\s=,;]+)/g, (m, pre, p) => {
  const segs = p.split('/').filter(Boolean);
  return pre + (segs.length <= 1 || SYSTEM_DIRS.has(segs[0]) ? p : `/${segs[0]}/…`);
});
/**
 * allow: bara de här namnen (diagnostikpaketet: variablerna som servern läser) – annars alla utom systemets egna.
 * names: false maskerar mappar (OFFSITE_DIR, ARR_PATH_MAP …) som i resten av paketet; hosts: egna domäner (ownHosts).
 * Adresser (*_URL) visas utan värdnamn: "http://<lan-ip>:7878", "https://<värd>".
 */
export function safeEnv(env = process.env, allow = null, { names = true, hosts = [] } = {}) {
  const out = {};
  for (const k of Object.keys(env).sort()) {
    if (SKIP_ENV.test(k) || !/^[A-Z][A-Z0-9_]*$/.test(k) || (allow && !allow.has(k))) continue;
    const v = String(env[k] ?? '');
    let x;
    if (SECRET_ENV.test(k)) x = v ? '(satt)' : '(tom)';
    else if (/_URLS?$/.test(k)) x = v.split(',').map(maskAddr).join(',');
    else { x = maskSupport(v, { names: true, hosts }); if (!names) x = maskPaths(x); }
    out[k] = x.slice(0, 300);
  }
  return out;
}

// ---------- tar (ustar) ----------
function header(name, size, mtime) {
  const h = Buffer.alloc(512, 0);
  const put = (s, off, len) => h.write(String(s).slice(0, len), off, len, 'utf8');
  const oct = (n, len) => n.toString(8).padStart(len - 1, '0') + '\0';
  put(name, 0, 100);
  put(oct(0o644, 8), 100, 8); put(oct(0, 8), 108, 8); put(oct(0, 8), 116, 8);
  put(oct(size, 12), 124, 12); put(oct(mtime, 12), 136, 12);
  h.fill(0x20, 148, 156); // kontrollsumman räknas med blanksteg i sitt eget fält
  put('0', 156, 1); put('ustar\0', 257, 6); put('00', 263, 2); put('braxhn', 265, 32); put('braxhn', 297, 32);
  let sum = 0; for (const b of h) sum += b;
  put(sum.toString(8).padStart(6, '0') + '\0 ', 148, 8);
  return h;
}
/** files: [{ name, text|data }] → Buffer (tar.gz). Namnen ska vara korta ASCII-namn (högst 100 tecken). */
export function tarGz(files, mtime = Math.floor(Date.now() / 1000)) {
  const parts = [];
  for (const f of files) {
    if (!/^[\w./-]{1,100}$/.test(f.name) || f.name.includes('..')) throw new Error(`ogiltigt filnamn i arkivet: ${f.name}`);
    const data = Buffer.isBuffer(f.data) ? f.data : Buffer.from(String(f.text ?? ''), 'utf8');
    parts.push(header(f.name, data.length, mtime), data);
    if (data.length % 512) parts.push(Buffer.alloc(512 - (data.length % 512), 0));
  }
  parts.push(Buffer.alloc(1024, 0));
  return zlib.gzipSync(Buffer.concat(parts), { level: 9 });
}

/** Läser ett tar.gz från tarGz() (för förhandsvisning i testerna) → [{ name, text }] */
export function untarGz(buf) {
  const tar = zlib.gunzipSync(buf), out = [];
  for (let off = 0; off + 512 <= tar.length;) {
    const h = tar.subarray(off, off + 512);
    if (h.every(b => b === 0)) break;
    const name = h.subarray(0, 100).toString('utf8').replace(/\0.*$/s, '');
    const size = parseInt(h.subarray(124, 136).toString('ascii').replace(/\0.*$/s, '').trim(), 8);
    out.push({ name, text: tar.subarray(off + 512, off + 512 + size).toString('utf8') });
    off += 512 + Math.ceil(size / 512) * 512;
  }
  return out;
}
