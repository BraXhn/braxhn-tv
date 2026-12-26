// Var servern sparar databas, bilder och loggar. Standard /config gäller bara servern själv (server/index.js, som i
// Docker-imagen och npm start) eller med CONFIG_DIR satt. Ett skript, ett test eller `node -e "import('./server/…')"`
// utan CONFIG_DIR får inte öppna /config: importen av db.js kör migreringarna och sparar app_version, så den riktiga
// databasen uppgraderades tyst när någon provade en servermodul på maskinen där servern kör.
// Ett eget verktyg som ska använda /config sätter CONFIG_DIR=/config uttryckligen.
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SERVER = fileURLToPath(new URL('./index.js', import.meta.url));

/** Huvudskriptet är servern (node server/index.js, även via symlänk eller relativ sökväg) */
export function isServerMain(argv1 = process.argv[1]) {
  if (!argv1) return false;
  const p = path.resolve(argv1);
  return p === SERVER || p === SERVER.slice(0, -3);
}

/**
 * CONFIG_DIR, eller /config för servern. Kastar annars ett fel som säger vad man ska göra.
 * tool: sökvägen till ett kommandoradsverktyg som körs för just /config (restore.js, via docker exec) – det får också
 * /config utan CONFIG_DIR när det är huvudskriptet, men aldrig i ett test.
 */
export function configDir(env = process.env, argv1 = process.argv[1], { tool = null } = {}) {
  if (env.CONFIG_DIR) return env.CONFIG_DIR;
  // node --test sätter NODE_TEST_CONTEXT i varje testfils process
  if (env.NODE_TEST_CONTEXT) throw new Error('CONFIG_DIR saknas i testet – sätt process.env.CONFIG_DIR till en tillfällig mapp innan servermoduler importeras');
  if (tool && argv1 && path.resolve(argv1) === tool) return '/config';
  if (!isServerMain(argv1)) throw new Error('CONFIG_DIR saknas – bara servern (node server/index.js) använder /config utan att få det angivet. Sätt CONFIG_DIR till en tillfällig mapp för att prova en servermodul, eller CONFIG_DIR=/config om du verkligen vill använda den riktiga databasen.');
  return '/config';
}
