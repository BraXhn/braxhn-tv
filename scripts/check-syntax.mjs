// Syntaxkontroll av all JavaScript och CSS som levereras eller testar den: server/, web/, test/, scripts/, relay/ och
// Pi-agentens inställningssida (apps/pi/agent) – samma mappar som integrity.json tar med (server/verify.js). Körs i CI före testerna.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
const bad = [];
// Mapparna räknas från arbetskatalogen (repots rot i npm run verify och CI); en mapp som saknas hoppas över
function* walk(d, re) { if (!fs.existsSync(d)) return; for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory() && e.name !== 'vendor' && e.name !== 'node_modules') yield* walk(p, re); else if (e.isFile() && re.test(e.name)) yield p; } }
const DIRS = ['server', 'web', 'test', 'scripts', 'relay', 'apps/pi/agent'];
let n = 0;
for (const d of DIRS) for (const f of walk(d, /\.m?js$/)) { n++; try { execFileSync(process.execPath, ['--check', f], { stdio: 'pipe' }); } catch (e) { bad.push(f + '\n' + e.stderr); } }
// Stilmallar: varje { måste stängas. Ett glömt } i ett @media-block gör att allt efter det bara gäller på den skärmbredden
// (hände när två funktioner lade regler sist i style.css) – webbläsaren säger inget om det.
for (const f of DIRS.flatMap(d => [...walk(d, /\.css$/)])) {
  const css = fs.readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' ')).replace(/"[^"\n]*"|'[^'\n]*'/g, '""');
  let depth = 0, open = 0;
  css.split('\n').forEach((l, i) => {
    for (const c of l) { if (c === '{') { if (!depth) open = i + 1; depth++; } else if (c === '}') depth--; }
    if (depth < 0) { bad.push(`${f}:${i + 1}: } utan {`); depth = 0; }
  });
  if (depth) bad.push(`${f}: ${depth} block stängs aldrig (det yttersta börjar på rad ${open})`);
  n++;
}
if (bad.length) { console.error(bad.join('\n')); process.exit(1); }
console.log(`Syntax OK (${n} filer)`);
