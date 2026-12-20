// Tillfälliga mappar för testerna (CONFIG_DIR, mediemappar, TRANSCODE_DIR …). En mapp från fs.mkdtempSync som ingen
// tar bort ligger kvar i /tmp efter varje körning (en GPU-testmapp är flera MB). tmpDir() skapar mappen och tar bort
// den när testprocessen avslutas – node --test kör varje testfil i en egen process, så det sker när filen är klar,
// även om ett test fallerade. BXTV_KEEP_TMP=1 behåller mapparna för felsökning.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dirs = new Set();
let hooked = false;

/** Ny tom mapp i /tmp (namnet börjar med prefix) som tas bort när processen avslutas */
export function tmpDir(prefix = 'bxtv-') {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  dirs.add(d);
  if (!hooked) { hooked = true; process.on('exit', removeAll); }
  return d;
}

/** Tar bort alla mappar som tmpDir() skapat (anropas vid avslut; går att anropa tidigare) */
export function removeAll() {
  if (process.env.BXTV_KEEP_TMP === '1') return;
  for (const d of dirs) {
    // En server som tester startat kan fortfarande skriva i mappen – ett nytt försök räcker oftast
    try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 3 }); dirs.delete(d); } catch {}
  }
}
