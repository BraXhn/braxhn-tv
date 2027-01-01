// Raspberry Pi-skärmen (apps/pi): agentens filer för självuppdatering. Skärmen frågar GET /api/pi/agent vid start
// och var sjätte timme; har en fil ändrats hämtas den från /api/pi/agent/<fil>, provas (--selftest) och tas i bruk.
// Startaren i avbilden (launcher.py) lägger tillbaka den förra versionen om den nya inte startar.
// Filerna är desamma som i förrådet (öppen källkod) – ingen inloggning behövs, och inget hemligt finns i dem.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { send, fail } from '../util.js';
import { route, pub } from '../http/router.js';
import { VERSION } from '../updates.js';

export const AGENT_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'apps', 'pi', 'agent');
// Bara de här filtyperna lämnas ut (agenten, startsidan för inställningar, mpv-skriptet och dess tangenter)
const OK_NAME = /^[a-z0-9_-]{1,40}\.(py|lua|conf|html|js|css|svg|json)$/;
const TYPES = { py: 'text/x-python', lua: 'text/plain', conf: 'text/plain', html: 'text/html', js: 'text/javascript', css: 'text/css', svg: 'image/svg+xml', json: 'application/json' };
let cache = null; // { key, list, version, bytes: Map }

/** Agentens filer med kontrollsummor. launcher.py lämnas aldrig ut: startaren byts bara med en ny avbild. */
export function agentFiles(dir = AGENT_DIR) {
  let names;
  try { names = fs.readdirSync(dir).filter(n => OK_NAME.test(n) && n !== 'launcher.py').sort(); } catch { return null; }
  const key = names.map(n => { try { const s = fs.statSync(path.join(dir, n)); return `${n}:${s.size}:${s.mtimeMs}`; } catch { return n; } }).join('|');
  if (cache?.key === key && cache.dir === dir) return cache;
  const bytes = new Map(), list = [];
  for (const n of names) {
    const b = fs.readFileSync(path.join(dir, n));
    bytes.set(n, b);
    list.push({ name: n, size: b.length, sha256: crypto.createHash('sha256').update(b).digest('hex') });
  }
  const main = bytes.get('braxhn_pi.py')?.toString('utf8') || '';
  const version = /^AGENT_VERSION\s*=\s*"([^"]+)"/m.exec(main)?.[1] || null;
  cache = { key, dir, list, version, bytes };
  return cache;
}

route('GET', '/api/pi/agent', pub, (c) => {
  const a = agentFiles();
  if (!a || !a.version) return fail(c.res, 404, 'Servern saknar filerna för Raspberry Pi-skärmen');
  send(c.res, 200, { agent: a.version, server: VERSION, files: a.list }, { 'Cache-Control': 'no-store' });
});
route('GET', '/api/pi/agent/:name', pub, (c) => {
  const a = agentFiles(), n = c.p.name;
  if (!a || !OK_NAME.test(n) || !a.bytes.has(n)) return fail(c.res, 404, 'Filen finns inte');
  send(c.res, 200, a.bytes.get(n), { 'Content-Type': TYPES[n.split('.').pop()] + '; charset=utf-8', 'Cache-Control': 'no-store' });
});
