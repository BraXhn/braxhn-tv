// Tunga databasjobb i en egen tråd med en egen anslutning, så att servern (händelseslingan) kan svara under tiden.
// Startas av inWorker() i db.js. En kopia av en databas på några hundra MB tar en sekund eller mer, på en
// långsam disk mycket längre; i serverns egen anslutning stod allt still så länge (strömmar hackade).
//   vacuum:     VACUUM INTO out – en hel, komprimerad kopia (läser i en egen transaktion, skrivningar går under tiden)
//   checkpoint: för över WAL-filen till databasen (PASSIVE), med truncate också kortar den (TRUNCATE)
import { parentPort, workerData } from 'node:worker_threads';
import { DatabaseSync } from 'node:sqlite';

const { job, file, out } = workerData;
let db;
try {
  db = new DatabaseSync(file);
  if (job === 'vacuum') {
    db.exec('PRAGMA busy_timeout=5000');
    db.exec(`VACUUM INTO '${String(out).replace(/'/g, "''")}'`);
    parentPort.postMessage({ ok: true });
  } else if (job === 'checkpoint') {
    // PASSIVE tar inget skrivlås: allt förs över medan servern skriver som vanligt. TRUNCATE (bara när filen ska kortas)
    // håller skrivlåset och väntar på läsare – kort väntan, som serverns egen, och nästan inget kvar att föra över.
    let r = db.prepare('PRAGMA wal_checkpoint(PASSIVE)').get();
    if (workerData.truncate && !r.busy && r.log === r.checkpointed) {
      db.exec('PRAGMA busy_timeout=100');
      r = db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get();
    }
    parentPort.postMessage({ ok: true, busy: r.busy, log: r.log, checkpointed: r.checkpointed });
  } else throw new Error('okänt databasjobb: ' + job);
} catch (e) {
  parentPort.postMessage({ ok: false, error: e.message, code: e.code, errcode: e.errcode });
} finally {
  try { db?.close(); } catch {}
}
