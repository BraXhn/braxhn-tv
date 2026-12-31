import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { searchKey, compactKey } from './searchkey.js';
import { configDir } from './configdir.js';

// Testerna, skript och prov med en servermodul får aldrig röra den riktiga /config (importen kör migreringarna). Som
// root syns det inte lokalt, men GitHub Actions kör som vanlig användare och bygget av Docker-imagen föll. Sätt
// CONFIG_DIR innan servermoduler importeras (dynamisk import efter process.env.CONFIG_DIR = …). Se configdir.js.
export const CONFIG = configDir();
export const IMAGES = path.join(CONFIG, 'images');
fs.mkdirSync(IMAGES, { recursive: true });

// Återställning: en förberedd databas (restore.db) byts in innan databasen öppnas
const DBFILE = path.join(CONFIG, 'braxhn-tv.db'), RESTORE = path.join(CONFIG, 'restore.db');
// En trasig eller ofullständig fil byts aldrig in – då startar servern inte alls
function validRestore(f) {
  try {
    const fd = fs.openSync(f, 'r'), head = Buffer.alloc(16);
    fs.readSync(fd, head, 0, 16, 0); fs.closeSync(fd);
    if (head.toString('latin1') !== 'SQLite format 3\0') return false;
    // Kontrollen kan skapa -wal/-shm bredvid filen; ta bort dem som inte fanns innan
    const extra = ['-wal', '-shm'].map(x => f + x).filter(x => !fs.existsSync(x));
    const t = new DatabaseSync(f, { readOnly: true });
    try {
      if (t.prepare('PRAGMA quick_check').get()?.quick_check !== 'ok') return false;
      // En annan SQLite-databas (inte BraXhn TV) får inte heller bytas in – då skulle servern starta tom
      const names = new Set(t.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(r => r.name));
      return ['users', 'items', 'progress', 'settings'].every(n => names.has(n));
    }
    finally { t.close(); for (const x of extra) fs.rmSync(x, { force: true }); }
  } catch { return false; }
}
// Rester från tidigare återställningar: en .part finns bara medan servern skriver den (aldrig vid start), och underkända
// kopior (.ogiltig-<tid>) behövs inte efter en vecka – annars låg de kvar i /config för alltid
const RESTORE_KEEP_MS = 7 * 86400e3;
try {
  for (const f of fs.readdirSync(CONFIG)) {
    const m = /^restore\.db(?:\.part|\.ogiltig-(\d+))$/.exec(f);
    if (m && (!m[1] || Date.now() - +m[1] > RESTORE_KEEP_MS)) fs.rmSync(path.join(CONFIG, f), { force: true });
  }
} catch {}
// En underkänd återställning sparas som inställning när databasen är öppen (restore_failed), så att Administration visar den
let restoreRejected = null, restoreDone = false;
if (fs.existsSync(RESTORE) && !validRestore(RESTORE)) {
  const at = Date.now(), bad = `${RESTORE}.ogiltig-${at}`;
  fs.renameSync(RESTORE, bad);
  restoreRejected = { at: Math.floor(at / 1000), file: path.basename(bad) };
  console.error('[db] Säkerhetskopian att återställa är trasig och användes inte – den sparades som', path.basename(bad));
}
if (fs.existsSync(RESTORE)) {
  restoreDone = true;
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  for (const ext of ['', '-wal', '-shm']) if (fs.existsSync(DBFILE + ext)) fs.renameSync(DBFILE + ext, `${DBFILE}.före-återställning-${stamp}${ext}`);
  fs.renameSync(RESTORE, DBFILE);
  console.log('[db] Säkerhetskopian återställdes. Den tidigare databasen sparades som', `braxhn-tv.db.före-återställning-${stamp}`);
}
export const RESTORE_FILE = RESTORE;
// Schemats version (PRAGMA user_version) som den här koden skapar – höj den med varje nytt steg i versionsmigreringarna
// längre ned. En databas med högre värde kommer från en nyare version av BraXhn TV (se nedgraderingsskyddet).
export const SCHEMA_VERSION = 8;
export const db = new DatabaseSync(DBFILE);
/**
 * Filer med lösenordshashar, inloggningar och nycklar läses bara av servern själv (0600): med Unraids UMASK=002 blev
 * de läsbara för alla som kommer åt appdata-mappen (andra containrar, en SMB-delning). Misslyckas tyst om filen ägs
 * av någon annan (servern får då inte ändra den, och startar ändå).
 */
export function privateFile(f) { try { if ((fs.statSync(f).mode & 0o077) !== 0) fs.chmodSync(f, 0o600); } catch {} }
export function privateFiles() {
  for (const f of [DBFILE, DBFILE + '-wal', DBFILE + '-shm', path.join(CONFIG, 'sso.key'), path.join(CONFIG, 'subsonic.key'), path.join(CONFIG, 'email.key')]) privateFile(f);
  const dir = process.env.BACKUP_DIR || path.join(CONFIG, 'backups');
  // Kopiorna före uppgradering ligger alltid i CONFIG/backups (även när BACKUP_DIR pekar någon annanstans)
  for (const d of new Set([dir, path.join(CONFIG, 'backups')])) {
    try { for (const f of fs.readdirSync(d)) if (/^(braxhn-tv-|före-uppgradering-).*\.db$/.test(f)) privateFile(path.join(d, f)); } catch {}
  }
}
privateFiles();
// Nedgraderingsskydd: en äldre image mot en databas som en nyare version redan migrerat kan skriva fel i tabeller och
// kolumner den inte känner till. Vägra starta med ett tydligt besked i stället – inget i databasen har ändrats än.
// ALLOW_DOWNGRADE=1 startar ändå (på egen risk).
{
  const uv = db.prepare('PRAGMA user_version').get().user_version;
  if (uv > SCHEMA_VERSION && process.env.ALLOW_DOWNGRADE !== '1') {
    let from = '';
    try { from = db.prepare("SELECT v FROM settings WHERE k='app_version'").get()?.v || ''; } catch {}
    const appV = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
    let copies = [];
    try { copies = fs.readdirSync(path.join(CONFIG, 'backups')).filter(f => f.startsWith(`före-uppgradering-${appV}-`)).sort(); } catch {}
    db.close();
    const msg = [
      `Databasen kommer från en nyare version av BraXhn TV${from ? ` (${from})` : ''} än den här (${appV}).`,
      `Schemat är ${uv}, den här versionen känner bara till ${SCHEMA_VERSION}. Servern startar inte, så att inget går förlorat.`,
      'Gör något av följande:',
      '  1. Byt tillbaka till den nyare imagen (Unraid: Repository ghcr.io/braxhn/braxhn-tv:latest, Apply).',
      copies.length
        ? `  2. Gå tillbaka till databasen från före uppgraderingen: kopiera backups/${copies.at(-1)} till ${RESTORE} och starta om (det som hänt sedan dess försvinner).`
        : `  2. Återställ en säkerhetskopia från en version ${appV} eller äldre: lägg den som ${RESTORE} och starta om.`,
      '  3. Starta ändå på egen risk med miljövariabeln ALLOW_DOWNGRADE=1.',
    ];
    for (const l of msg) console.error('[db] ' + l);
    process.exit(78);
  }
}
// Låst databas (ett annat program – sqlite3, ett säkerhetskopieringsverktyg – skriver i filen): vänta en stund i stället
// för att ge "database is locked" direkt. Under starten (migreringarna, inget att svara på än) 3 s; när servern tar emot
// förfrågningar (servingMode, anropas av app.js) bara DB_BUSY_MS, se "låst databas" längre ned. WAL-filen krymps
// tillbaka efter en kontrollpunkt (annars stannar den på sin största storlek); normalt gör checkWal nedan det.
db.exec('PRAGMA busy_timeout=3000; PRAGMA journal_size_limit=67108864');
// Säkerhetskopia före uppgradering: ny programversion mot en befintlig databas (schemat ändras strax nedan).
// Sparas i backups/ som före-uppgradering-<gammal version>-<tid>.db; de DB_UPGRADE_BACKUPS (standard 3) senaste behålls.
{
  const APP_VERSION = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
  const KEEP = Math.max(1, parseInt(process.env.DB_UPGRADE_BACKUPS) || 3);
  let prev = null;
  try { prev = db.prepare("SELECT v FROM settings WHERE k='app_version'").get()?.v ?? ''; } catch {} // ny databas: ingen tabell än
  if (prev !== null && prev !== APP_VERSION) {
    try {
      const dir = path.join(path.dirname(DBFILE), 'backups');
      fs.mkdirSync(dir, { recursive: true });
      const out = path.join(dir, `före-uppgradering-${(prev || 'okänd').replace(/[^\p{L}\p{N}.-]/gu, '')}-${Date.now()}.db`);
      db.exec(`VACUUM INTO '${out.replace(/'/g, "''")}'`);
      privateFile(out); // hela databasen med lösenordshashar och nycklar: bara servern får läsa den
      const old = fs.readdirSync(dir).filter(f => f.startsWith('före-uppgradering-')).map(f => ({ f, t: fs.statSync(path.join(dir, f)).mtimeMs })).sort((a, b) => b.t - a.t);
      for (const x of old.slice(KEEP)) fs.rmSync(path.join(dir, x.f), { force: true });
      console.log(`[db] uppgradering ${prev || '?'} → ${APP_VERSION}: säkerhetskopia sparad som backups/${path.basename(out)}`);
    } catch (e) { console.warn('[db] kunde inte spara säkerhetskopia före uppgradering:', e.message); }
  }
  globalThis.__braxhnAppVersion = APP_VERSION;
}
db.exec(`
PRAGMA journal_mode=WAL;
PRAGMA synchronous=NORMAL;
PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS users(
  id INTEGER PRIMARY KEY, name TEXT UNIQUE COLLATE NOCASE NOT NULL,
  pass TEXT NOT NULL, is_admin INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS sessions(
  token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS libraries(
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, type TEXT NOT NULL CHECK(type IN('movie','show','music')),
  path TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS items(
  id INTEGER PRIMARY KEY,
  library_id INTEGER NOT NULL REFERENCES libraries(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK(kind IN('movie','show','episode')),
  parent_id INTEGER REFERENCES items(id) ON DELETE CASCADE,
  title TEXT NOT NULL, sort_title TEXT, year INTEGER, season INTEGER, episode INTEGER,
  path TEXT, size INTEGER, mtime INTEGER, duration REAL, container TEXT,
  vcodec TEXT, acodec TEXT, width INTEGER, height INTEGER, streams TEXT,
  overview TEXT, rating REAL, tmdb_id INTEGER, meta_done INTEGER NOT NULL DEFAULT 0,
  poster INTEGER NOT NULL DEFAULT 0, backdrop INTEGER NOT NULL DEFAULT 0, thumb INTEGER NOT NULL DEFAULT 0,
  added INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS items_lib ON items(library_id, kind);
CREATE INDEX IF NOT EXISTS items_parent ON items(parent_id);
CREATE INDEX IF NOT EXISTS items_path ON items(path);
CREATE TABLE IF NOT EXISTS progress(
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  position REAL NOT NULL DEFAULT 0, duration REAL, watched INTEGER NOT NULL DEFAULT 0,
  updated INTEGER NOT NULL, PRIMARY KEY(user_id,item_id));
CREATE TABLE IF NOT EXISTS settings(k TEXT PRIMARY KEY, v TEXT);
`);

// ---- migreringar ----
const cols = (t) => new Set(db.prepare(`PRAGMA table_info(${t})`).all().map(r => r.name));
const addCol = (t, c, def) => { if (!cols(t).has(c)) db.exec(`ALTER TABLE ${t} ADD COLUMN ${c} ${def}`); };
addCol('sessions', 'kind', "TEXT NOT NULL DEFAULT 'web'");
addCol('sessions', 'expires', 'INTEGER');
addCol('items', 'intro_start', 'REAL');
addCol('items', 'intro_end', 'REAL');
addCol('items', 'credits_start', 'REAL');
addCol('items', 'markers_done', 'INTEGER NOT NULL DEFAULT 0');
addCol('items', 'hdr', 'TEXT');
addCol('sessions', 'scope_item', 'INTEGER');
addCol('sessions', 'ua', 'TEXT');
addCol('sessions', 'ip', 'TEXT');
addCol('sessions', 'last_seen', 'INTEGER');
addCol('users', 'totp_secret', 'TEXT');
addCol('users', 'totp_pending', 'TEXT');
addCol('users', 'totp_enabled', 'INTEGER NOT NULL DEFAULT 0');
addCol('users', 'totp_last', 'INTEGER NOT NULL DEFAULT 0');
addCol('users', 'recovery', 'TEXT');
addCol('users', 'remote_allowed', 'INTEGER NOT NULL DEFAULT 1');
addCol('users', 'pw_changed', 'INTEGER');
db.exec(`CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY, ts INTEGER NOT NULL, user_id INTEGER, user_name TEXT,
  ip TEXT, event TEXT NOT NULL, detail TEXT);
CREATE INDEX IF NOT EXISTS audit_ts ON audit(ts);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);`);
addCol('items', 'genres', 'TEXT');
addCol('items', 'recap_start', 'REAL');
addCol('items', 'recap_end', 'REAL');
addCol('items', 'trickplay', 'INTEGER NOT NULL DEFAULT 0');
addCol('items', 'cert', 'TEXT');
addCol('items', 'age', 'INTEGER');
addCol('items', 'collection_id', 'INTEGER');
addCol('users', 'parent_id', 'INTEGER');
addCol('users', 'pin', 'TEXT');
addCol('users', 'max_age', 'INTEGER');
// Webbklientens språk per profil ('sv' | 'en', NULL = inte valt ännu → svenska)
addCol('users', 'lang', 'TEXT');
addCol('users', 'color', 'TEXT');
// Åldersgränsen på ett konto (inbjudan med åldersgräns, barnkonto via enkel inloggning) är taket för hushållets profiler:
// en profil får aldrig ha högre eller ingen gräns. Förut kunde ett barnkonto skapa profilen "Fri" utan gräns och byta
// dit med sitt eget lösenord. Triggrarna gäller alla vägar in (profiler i webben, Plex-importen, enkel inloggning som
// sänker kontots gräns); UPDATE-satsen rättar profiler som skapats före rättelsen. Administratörens profiler begränsas inte.
db.exec(`CREATE TRIGGER IF NOT EXISTS users_age_cap_profile AFTER INSERT ON users WHEN NEW.parent_id IS NOT NULL BEGIN
  UPDATE users SET max_age=(SELECT p.max_age FROM users p WHERE p.id=NEW.parent_id) WHERE id=NEW.id AND EXISTS (SELECT 1 FROM users p
    WHERE p.id=NEW.parent_id AND p.is_admin=0 AND p.max_age IS NOT NULL AND (NEW.max_age IS NULL OR NEW.max_age > p.max_age)); END;
CREATE TRIGGER IF NOT EXISTS users_age_cap_profile_upd AFTER UPDATE OF max_age, parent_id ON users WHEN NEW.parent_id IS NOT NULL BEGIN
  UPDATE users SET max_age=(SELECT p.max_age FROM users p WHERE p.id=NEW.parent_id) WHERE id=NEW.id AND EXISTS (SELECT 1 FROM users p
    WHERE p.id=NEW.parent_id AND p.is_admin=0 AND p.max_age IS NOT NULL AND (NEW.max_age IS NULL OR NEW.max_age > p.max_age)); END;
CREATE TRIGGER IF NOT EXISTS users_age_cap_root AFTER UPDATE OF max_age, is_admin ON users
  WHEN NEW.parent_id IS NULL AND NEW.is_admin=0 AND NEW.max_age IS NOT NULL BEGIN
  UPDATE users SET max_age=NEW.max_age WHERE parent_id=NEW.id AND (max_age IS NULL OR max_age > NEW.max_age); END;
UPDATE users SET max_age=(SELECT p.max_age FROM users p WHERE p.id=users.parent_id) WHERE parent_id IS NOT NULL AND EXISTS (SELECT 1 FROM users p
  WHERE p.id=users.parent_id AND p.is_admin=0 AND p.max_age IS NOT NULL AND (users.max_age IS NULL OR users.max_age > p.max_age));`);
db.exec(`CREATE TABLE IF NOT EXISTS collections(id INTEGER PRIMARY KEY, name TEXT NOT NULL, overview TEXT,
  poster INTEGER NOT NULL DEFAULT 0, backdrop INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS watchlist(user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE, added INTEGER NOT NULL, PRIMARY KEY(user_id,item_id));
CREATE INDEX IF NOT EXISTS items_coll ON items(collection_id);`);
// v0.5: biblioteket får även typen 'music' (SQLite kan inte ändra CHECK – bygg om tabellen)
if (!/'music'/.test(db.prepare("SELECT sql FROM sqlite_master WHERE name='libraries'").get().sql)) {
  db.exec(`PRAGMA foreign_keys=OFF; BEGIN;
    CREATE TABLE libraries_new(id INTEGER PRIMARY KEY, name TEXT NOT NULL, type TEXT NOT NULL CHECK(type IN('movie','show','music')), path TEXT NOT NULL);
    INSERT INTO libraries_new SELECT id,name,type,path FROM libraries; DROP TABLE libraries; ALTER TABLE libraries_new RENAME TO libraries;
    COMMIT; PRAGMA foreign_keys=ON;`);
}
db.exec(`CREATE TABLE IF NOT EXISTS artists(id INTEGER PRIMARY KEY, library_id INTEGER NOT NULL REFERENCES libraries(id) ON DELETE CASCADE,
  name TEXT NOT NULL, sort_name TEXT);
CREATE UNIQUE INDEX IF NOT EXISTS artists_name ON artists(library_id, name COLLATE NOCASE);
CREATE TABLE IF NOT EXISTS albums(id INTEGER PRIMARY KEY, library_id INTEGER NOT NULL REFERENCES libraries(id) ON DELETE CASCADE,
  artist_id INTEGER REFERENCES artists(id) ON DELETE SET NULL, title TEXT NOT NULL, sort_title TEXT, year INTEGER, genre TEXT,
  cover INTEGER NOT NULL DEFAULT 0, dir TEXT, added INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS albums_artist ON albums(artist_id);
CREATE TABLE IF NOT EXISTS tracks(id INTEGER PRIMARY KEY, library_id INTEGER NOT NULL REFERENCES libraries(id) ON DELETE CASCADE,
  album_id INTEGER REFERENCES albums(id) ON DELETE CASCADE, artist_id INTEGER REFERENCES artists(id) ON DELETE SET NULL,
  title TEXT NOT NULL, track_no INTEGER, disc_no INTEGER, duration REAL, path TEXT NOT NULL, size INTEGER, mtime INTEGER,
  codec TEXT, bitrate INTEGER, sample_rate INTEGER, channels INTEGER, added INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS tracks_album ON tracks(album_id, disc_no, track_no);
CREATE INDEX IF NOT EXISTS tracks_path ON tracks(path);
CREATE TABLE IF NOT EXISTS playlists(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, name TEXT NOT NULL, created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS playlist_items(playlist_id INTEGER NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
  track_id INTEGER NOT NULL REFERENCES tracks(id) ON DELETE CASCADE, pos INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS pli ON playlist_items(playlist_id, pos);
CREATE TABLE IF NOT EXISTS track_plays(user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  track_id INTEGER NOT NULL REFERENCES tracks(id) ON DELETE CASCADE, ts INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS tp_user ON track_plays(user_id, ts);
CREATE TABLE IF NOT EXISTS favorites(user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  track_id INTEGER NOT NULL REFERENCES tracks(id) ON DELETE CASCADE, PRIMARY KEY(user_id, track_id));`);
// v0.5: ljudböcker som bibliotekstyp + anime-flagga
if (!/'audiobook'/.test(db.prepare("SELECT sql FROM sqlite_master WHERE name='libraries'").get().sql)) {
  db.exec(`PRAGMA foreign_keys=OFF; BEGIN;
    CREATE TABLE libraries_new(id INTEGER PRIMARY KEY, name TEXT NOT NULL, type TEXT NOT NULL CHECK(type IN('movie','show','music','audiobook')), path TEXT NOT NULL,
      anime INTEGER NOT NULL DEFAULT 0);
    INSERT INTO libraries_new(id,name,type,path) SELECT id,name,type,path FROM libraries; DROP TABLE libraries; ALTER TABLE libraries_new RENAME TO libraries;
    COMMIT; PRAGMA foreign_keys=ON;`);
}
addCol('items', 'match_locked', 'INTEGER NOT NULL DEFAULT 0');
addCol('items', 'abs_episode', 'INTEGER');
addCol('items', 'sub_auto', 'INTEGER NOT NULL DEFAULT 0');
addCol('items', 'chapters', 'TEXT');
addCol('items', 'src_name', 'TEXT'); // seriens namn enligt mappen/filen (TMDB kan byta titel)
// Rollista och trailers: credits_done = rollistan hämtad (1) eller saknas hos TMDB (2), trailer_yt = YouTube-nyckel från TMDB
addCol('items', 'credits_done', 'INTEGER NOT NULL DEFAULT 0');
addCol('items', 'trailer_yt', 'TEXT');
// Flera versioner av samma film: versionen pekar på huvudraden (NULL = huvudrad / vanlig titel)
addCol('items', 'version_of', 'INTEGER REFERENCES items(id) ON DELETE SET NULL');
// Avsnittsnummer gissat ur namnordningen (fil utan nummer) – matchas mot TMDB på titel i stället för nummer
addCol('items', 'ep_guess', 'INTEGER NOT NULL DEFAULT 0');
// Webbinloggning: 1 = håll inloggad i 30 dagar, 0 = bara tills webbläsaren stängs (och högst 12 h utan aktivitet)
addCol('sessions', 'remember', 'INTEGER NOT NULL DEFAULT 1');
// Media- och bildtoken: vilken inloggning (web/app, sessions.rowid) som begärde dem. När inloggningen tas bort, loggas
// ut eller byter profil försvinner de med den (auth.js endSessions). NULL = äldre token eller utan inloggning bakom.
addCol('sessions', 'parent', 'INTEGER');
db.exec('CREATE INDEX IF NOT EXISTS sessions_parent ON sessions(parent) WHERE parent IS NOT NULL');
// Delindex (bara versionerna): som vanligt index räknade statistiken (sqlite_stat1) NULL som många olika värden, så
// med några hundra versioner trodde SQLite att version_of IS NULL gav ~200 rader och valde indexet för alla listor –
// hela items i stället för bibliotekets index (5 000 filmer: 31 → 7 ms för id-listan). version_of=? använder det ändå.
if (!/WHERE/i.test(db.prepare("SELECT sql FROM sqlite_master WHERE type='index' AND name='items_version'").get()?.sql ?? 'WHERE')) db.exec('DROP INDEX items_version');
db.exec('CREATE INDEX IF NOT EXISTS items_version ON items(version_of) WHERE version_of IS NOT NULL');
// Lyssningsfunktioner – jämn ljudnivå: ReplayGain i dB mot -18 LUFS, toppvärde (linjärt) och källa ('tag', 'mätt', 'fel'; NULL = inte kontrollerat)
addCol('tracks', 'rg_track', 'REAL');
addCol('tracks', 'rg_album', 'REAL');
addCol('tracks', 'rg_peak', 'REAL');
addCol('tracks', 'loudness', 'TEXT');
// Albumläge och glapplöst: albumets toppvärde ur taggen, albumets ljudnivå räknad ur spårens (albums.rg_*) och trim/tystnad i kanterna
// (tracks.gl, JSON från server/gapless.js – NULL = inte analyserat)
addCol('tracks', 'rg_album_peak', 'REAL');
addCol('tracks', 'gl', 'TEXT');
addCol('albums', 'rg_gain', 'REAL');
addCol('albums', 'rg_peak', 'REAL');
// Lyssningsinställningar (server/listening.js): skapas här så att nya kolumner når befintliga databaser
db.exec(`CREATE TABLE IF NOT EXISTS listen_prefs(user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  normalize INTEGER NOT NULL DEFAULT 1, skip_back INTEGER NOT NULL DEFAULT 15, skip_fwd INTEGER NOT NULL DEFAULT 30,
  skip_silence INTEGER NOT NULL DEFAULT 0, updated INTEGER);`);
addCol('listen_prefs', 'norm_mode', "TEXT NOT NULL DEFAULT 'track'");
addCol('listen_prefs', 'gapless', 'INTEGER NOT NULL DEFAULT 1');
addCol('listen_prefs', 'crossfade', 'INTEGER NOT NULL DEFAULT 0');
addCol('listen_prefs', 'speech_level', 'INTEGER NOT NULL DEFAULT 0'); // jämn ljudnivå för tal (ljudböcker/poddar i webben)
addCol('listen_prefs', 'remote_quality', "TEXT NOT NULL DEFAULT 'auto'"); // musikens kvalitet utanför hemmet (webben)
// Skärmtid, notiser om nya avsnitt och automatisk offline-synk (JSON per användare)
addCol('users', 'screen_time', 'TEXT');
addCol('users', 'notify_personal', 'TEXT');
addCol('users', 'offline_sync', 'TEXT');
// Bio-läge: trailers/förfilm före filmer (JSON per användare, server/cinema.js)
addCol('users', 'cinema', 'TEXT');
// Uppspelningsval: ljud-/undertextspråk, undertextläge, automatisk överhoppning, nästa avsnitt och standardkvalitet
// (JSON per användare, server/playprefs.js)
addCol('users', 'playback_prefs', 'TEXT');
// Platshållarfärg per bild ('#rrggbb', '' = kunde inte läsas, NULL = inte uträknad) – server/imgcolor.js
addCol('items', 'poster_color', 'TEXT');
addCol('items', 'backdrop_color', 'TEXT');
addCol('items', 'thumb_color', 'TEXT');
// Premiärdatum från TMDB ('YYYY-MM-DD', hyllan "Den här dagen") och startsidans egen ordning per användare (JSON, server/homeshelves.js)
addCol('items', 'released', 'TEXT');
addCol('users', 'home_layout', 'TEXT');
// Rättigheter per användare (server/perms.js): libraries = JSON-lista med biblioteks-id (NULL = alla; profiler ärver kontots),
// can_download = originalfil/offline/musikappars nedladdning, remote_quality = kvalitetstak utanför hemmet (NULL = serverns),
// max_streams = högsta antal samtidiga videoströmmar för hushållet (NULL = obegränsat)
addCol('users', 'libraries', 'TEXT');
addCol('users', 'can_download', 'INTEGER NOT NULL DEFAULT 1');
addCol('users', 'remote_quality', 'TEXT');
addCol('users', 'max_streams', 'INTEGER');
// trusted = betrodd: önskemål (filmer, serier, musik, böcker) godkänns direkt. Profiler ärver kontots (server/perms.js trustedRequests).
addCol('users', 'trusted', 'INTEGER NOT NULL DEFAULT 0');
// Inbjudningslänkar (server/invites.js): token lagras bara som SHA-256, perms = förvalda rättigheter (JSON), engångs
db.exec(`CREATE TABLE IF NOT EXISTS invites(id INTEGER PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE, created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created INTEGER NOT NULL, expires INTEGER NOT NULL, perms TEXT NOT NULL, note TEXT, used_at INTEGER, used_by INTEGER REFERENCES users(id) ON DELETE SET NULL, used_name TEXT);`);
// "Ta bort från Fortsätt titta" för en serie: döljer nästa avsnitt tills man tittar på serien igen (progress.updated > at)
db.exec(`CREATE TABLE IF NOT EXISTS continue_hidden(user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE, at INTEGER NOT NULL, PRIMARY KEY(user_id,item_id));`);
// Scrobbling av musik per person (ListenBrainz/Last.fm): kopplingen (token/sessionsnyckel – lämnas aldrig ut i API:t)
// och kön med lyssningar. En rad i kön blir en lyssning när due passerats (spåret spelat ≥ 50 % eller 4 min);
// raden tas bort när tjänsten tagit emot den, annars nytt försök vid next_try.
db.exec(`CREATE TABLE IF NOT EXISTS scrobble_accounts(user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, service TEXT NOT NULL,
  secret TEXT NOT NULL, username TEXT, error TEXT, connected INTEGER NOT NULL, last_ok INTEGER, PRIMARY KEY(user_id, service));
CREATE TABLE IF NOT EXISTS scrobble_queue(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, service TEXT NOT NULL,
  track_id INTEGER, artist TEXT NOT NULL, title TEXT NOT NULL, album TEXT, album_artist TEXT, duration INTEGER, track_no INTEGER,
  listened_at INTEGER NOT NULL, due INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, next_try INTEGER NOT NULL DEFAULT 0, error TEXT,
  UNIQUE(user_id, service, listened_at, title));`);
// Smarta spellistor med egna regler (server/smartlists.js): def = reglerna som JSON (vitlistade fält/operatorer),
// shared = synlig för alla användare på servern, updated i ms (nyckel i den korta resultatcachen)
db.exec(`CREATE TABLE IF NOT EXISTS smart_playlists(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL, def TEXT NOT NULL, shared INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL, updated INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS smartpl_user ON smart_playlists(user_id);`);
// Egna samlingar (filmer och serier): delade (alla profiler, skapas av administratörer) eller privata (bara skaparen).
// sort: manual (pos), title, year eller added (när titeln lades i samlingen). on_home = visas som hylla på startsidan.
db.exec(`CREATE TABLE IF NOT EXISTS custom_collections(id INTEGER PRIMARY KEY, owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL, overview TEXT, shared INTEGER NOT NULL DEFAULT 0, sort TEXT NOT NULL DEFAULT 'manual', on_home INTEGER NOT NULL DEFAULT 0,
  created INTEGER NOT NULL, updated INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS custom_collection_items(collection_id INTEGER NOT NULL REFERENCES custom_collections(id) ON DELETE CASCADE,
  item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE, pos INTEGER NOT NULL, added INTEGER NOT NULL, PRIMARY KEY(collection_id,item_id));`);
// Kalender för kommande och saknade avsnitt (server/calendar.js): seriens status hos TMDB, avsnitten med sändningsdatum
// och den personliga kalendertoken för iCal-prenumerationen (egen tabell – den är ingen inloggning och når inget annat API)
db.exec(`CREATE TABLE IF NOT EXISTS calendar_shows(show_id INTEGER PRIMARY KEY REFERENCES items(id) ON DELETE CASCADE,
  tmdb_id INTEGER NOT NULL, status TEXT, network TEXT, next_air TEXT, last_air TEXT, fetched INTEGER NOT NULL DEFAULT 0, error TEXT);
CREATE TABLE IF NOT EXISTS calendar_episodes(show_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  season INTEGER NOT NULL, episode INTEGER NOT NULL, name TEXT, air_date TEXT, PRIMARY KEY(show_id, season, episode));
CREATE TABLE IF NOT EXISTS calendar_tokens(user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  token TEXT NOT NULL UNIQUE, created INTEGER NOT NULL, last_used INTEGER);`);
// Ljudböckernas metadata från nätet (bookmeta.js) och för hand. Egen tabell bredvid books (som skannern äger och skriver om
// från taggarna): state 0 = inte försökt, 1 = matchad, 2 = ingen träff (tried = senaste försöket); locked = vald för hand
// ("Fel bok?"), hämtas aldrig om automatiskt; edits = JSON med fält som administratören ändrat ('' = tömt) och som går före allt annat;
// chapters = kapitel från Audnexus (används bara när filen saknar egna); cover_net = omslaget hämtades från källan.
db.exec(`CREATE TABLE IF NOT EXISTS book_meta(book_id INTEGER PRIMARY KEY REFERENCES books(id) ON DELETE CASCADE,
  state INTEGER NOT NULL DEFAULT 0, locked INTEGER NOT NULL DEFAULT 0, tried INTEGER, source TEXT, source_id TEXT, src_title TEXT,
  subtitle TEXT, narrator TEXT, description TEXT, publisher TEXT, year INTEGER, isbn TEXT, asin TEXT, language TEXT, genres TEXT,
  series TEXT, series_no TEXT, chapters TEXT, cover_net INTEGER NOT NULL DEFAULT 0, edits TEXT);`);
// chapters_edit = kapitel som administratören redigerat (kapitelredigeraren, server/booktools.js) – går före filens och
// Audnexus kapitel och skriver aldrig om filen (det gör bara "Skriv in i filen" på begäran).
addCol('book_meta', 'chapters_edit', 'TEXT');
// rl_tries/next_try: automatiska försök som stoppats av "för många anrop" (429) i rad – boken försöks igen först vid
// next_try (1 h, 4 h, 16 h … backoff.nextTrySec), så att samma bok inte står först i kön och får samma 429 varje timme
addCol('book_meta', 'rl_tries', 'INTEGER NOT NULL DEFAULT 0');
addCol('book_meta', 'next_try', 'INTEGER');
// books (skannern i audiobooks.js äger raderna) skapas här: book_feeds och book_listen nedan har främmande nycklar till den,
// och SQLite behöver tabellen när en användare eller ett bibliotek tas bort (kaskaden) även om audiobooks.js inte laddats
db.exec(`CREATE TABLE IF NOT EXISTS books(id INTEGER PRIMARY KEY, library_id INTEGER NOT NULL REFERENCES libraries(id) ON DELETE CASCADE,
  key TEXT NOT NULL, title TEXT NOT NULL, sort_title TEXT, author TEXT, narrator TEXT, series TEXT, year INTEGER, description TEXT,
  cover INTEGER NOT NULL DEFAULT 0, duration REAL, chapters TEXT, added INTEGER NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS books_key ON books(library_id, key);`);
// Ljudböckernas verktyg (server/booktools.js, server/bookfeeds.js):
// book_feeds: privata RSS-flöden per profil för en bok eller en serie (poddappar). token = SHA-256 av nyckeln i adressen
//   (visas bara när flödet skapas), återkallas genom att raden tas bort. Gäller bara /api/feeds/* (routealternativet feed).
// book_listen: lyssnad tid (väggklocka, sekunder) per profil, bok och dag (lokal dag YYYY-MM-DD).
// book_trash: originalfiler som sammanslagning till M4B eller inskrivna kapitel ersatt – i papperskorgen till "until".
db.exec(`CREATE TABLE IF NOT EXISTS book_feeds(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token TEXT NOT NULL UNIQUE, kind TEXT NOT NULL CHECK(kind IN('book','series')), book_id INTEGER REFERENCES books(id) ON DELETE CASCADE,
  library_id INTEGER REFERENCES libraries(id) ON DELETE CASCADE, series TEXT, created INTEGER NOT NULL, last_used INTEGER);
CREATE INDEX IF NOT EXISTS book_feeds_user ON book_feeds(user_id);
CREATE TABLE IF NOT EXISTS book_listen(user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  book_id INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE, day TEXT NOT NULL, seconds REAL NOT NULL DEFAULT 0,
  PRIMARY KEY(user_id, book_id, day));
CREATE INDEX IF NOT EXISTS book_listen_day ON book_listen(user_id, day);
CREATE TABLE IF NOT EXISTS book_trash(id INTEGER PRIMARY KEY, book_id INTEGER, path TEXT NOT NULL, trash_path TEXT NOT NULL,
  reason TEXT, created INTEGER NOT NULL, until INTEGER NOT NULL);`);
// Musikappar (Subsonic/OpenSubsonic, server/subsonic.js): ett app-lösenord per användare/profil. enc = lösenordet krypterat
// med AES-256-GCM och nyckeln i /config/subsonic.key (md5-inloggningen behöver klartexten), key_hash = SHA-256 för
// klartext-/apiKey-inloggning. Stjärnor på album och artister (spår använder favorites som webben).
db.exec(`CREATE TABLE IF NOT EXISTS subsonic_passwords(user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  enc TEXT NOT NULL, key_hash TEXT NOT NULL UNIQUE, created INTEGER NOT NULL, created_ip TEXT, trusted INTEGER NOT NULL DEFAULT 0,
  last_used INTEGER, last_ip TEXT, client TEXT);
CREATE TABLE IF NOT EXISTS album_stars(user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  album_id INTEGER NOT NULL REFERENCES albums(id) ON DELETE CASCADE, created INTEGER NOT NULL, PRIMARY KEY(user_id, album_id));
CREATE TABLE IF NOT EXISTS artist_stars(user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  artist_id INTEGER NOT NULL REFERENCES artists(id) ON DELETE CASCADE, created INTEGER NOT NULL, PRIMARY KEY(user_id, artist_id));`);
addCol('favorites', 'created', 'INTEGER');
addCol('playlists', 'comment', 'TEXT');
addCol('playlists', 'changed', 'INTEGER');
// Ljudanalys av musik (server/sonic.js): ver = analysens version (sonic-dsp.js VERSION), mtime = spårfilens mtime vid
// analysen (ändrad fil → analyseras om), ok = 0 om filen inte gick att analysera, ms = tid för analysen.
// vec = egenskaperna som Float32-vektor (DIMS i sonic-dsp.js); bpm/energy (0–100)/speech/key även som kolumner för
// visning och smarta spellistor.
db.exec(`CREATE TABLE IF NOT EXISTS track_sonic(track_id INTEGER PRIMARY KEY REFERENCES tracks(id) ON DELETE CASCADE,
  ver INTEGER NOT NULL, mtime INTEGER, analyzed INTEGER NOT NULL, ok INTEGER NOT NULL DEFAULT 1, ms INTEGER,
  bpm REAL, energy REAL, speech REAL, key TEXT, vec BLOB);`);
// Uppspelningshistorik (activity.js, playstats.js). Tabellen skapades tidigare i activity.js – den skapas här så att
// de nya kolumnerna når befintliga databaser. En rad = en tittning (samma titel inom 30 min slås ihop): ts = start,
// ended = senaste aktivitet, played = sekunder som faktiskt spelats, pos_start/pos_end = position i filen,
// kbps = uppskattad bithastighet (omkodningens steg eller filens), title/kind/show_*/library_id = kopia av titeln
// (historiken finns kvar när filen tas bort).
db.exec(`CREATE TABLE IF NOT EXISTS plays(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, item_id INTEGER NOT NULL, ts INTEGER NOT NULL,
  mode TEXT, remote INTEGER, device TEXT);`);
for (const [c, def] of [['ended', 'INTEGER'], ['played', 'REAL NOT NULL DEFAULT 0'], ['pos_start', 'REAL'], ['pos_end', 'REAL'], ['ip', 'TEXT'],
  ['quality', 'TEXT'], ['kbps', 'INTEGER'], ['duration', 'REAL'], ['title', 'TEXT'], ['kind', 'TEXT'], ['year', 'INTEGER'], ['season', 'INTEGER'],
  ['episode', 'INTEGER'], ['show_id', 'INTEGER'], ['show_title', 'TEXT'], ['library_id', 'INTEGER']]) addCol('plays', c, def);
// Webhooks (webhooks.js): user_id NULL = serverns (administratören, alla händelser), annars personens egna händelser.
// secret = HMAC-nyckeln för X-BraXhn-Signature (visas bara när den skapas). allow_local = administratören har uttryckligen
// tillåtit en adress i hemnätet (Home Assistant). Kön har omförsök med backoff; loggen sparar de senaste leveranserna.
db.exec(`CREATE TABLE IF NOT EXISTS webhooks(id INTEGER PRIMARY KEY, user_id INTEGER REFERENCES users(id) ON DELETE CASCADE, name TEXT NOT NULL,
  url TEXT NOT NULL, events TEXT NOT NULL, format TEXT NOT NULL DEFAULT 'json', secret TEXT NOT NULL, allow_local INTEGER NOT NULL DEFAULT 0,
  enabled INTEGER NOT NULL DEFAULT 1, created INTEGER NOT NULL, last_ok INTEGER, last_error TEXT);
CREATE TABLE IF NOT EXISTS webhook_queue(id INTEGER PRIMARY KEY, hook_id INTEGER NOT NULL REFERENCES webhooks(id) ON DELETE CASCADE, event TEXT NOT NULL,
  body TEXT NOT NULL, created INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, next_try INTEGER NOT NULL DEFAULT 0, error TEXT);
CREATE TABLE IF NOT EXISTS webhook_log(id INTEGER PRIMARY KEY, hook_id INTEGER NOT NULL REFERENCES webhooks(id) ON DELETE CASCADE, event TEXT NOT NULL,
  ts INTEGER NOT NULL, status INTEGER, ok INTEGER NOT NULL, error TEXT, attempt INTEGER NOT NULL, ms INTEGER);`);
// Musikmetadata från nätet (server/musicmeta.js). artist_meta: state 0 = inte försökt, 1 = matchad mot MusicBrainz (mbid),
// 2 = ingen säker träff (tried = senaste försöket); locked = vald för hand ("Fel artist?"); kind = Person/Group …,
// life_begin/life_end = född/bildad och död/upplöst (ÅÅÅÅ[-MM[-DD]]); genres/links/related = JSON; bio från Wikipedia
// (bio_lang sv/en, bio_url = artikeln); image/backdrop = 1 när bilden finns i /config/images (ar<id>-photo/-bg.jpg).
// album_meta: releasegruppen i MusicBrainz (kind = album/single/ep/compilation/live …) och beskrivningen från Wikipedia.
// track_lyrics: låttexter från LRCLIB (state 1 = hittad, 2 = ingen; fetched = när), bara när filen saknar egen text.
db.exec(`CREATE TABLE IF NOT EXISTS artist_meta(artist_id INTEGER PRIMARY KEY REFERENCES artists(id) ON DELETE CASCADE,
  state INTEGER NOT NULL DEFAULT 0, locked INTEGER NOT NULL DEFAULT 0, tried INTEGER, fetched INTEGER, mbid TEXT, mb_name TEXT, kind TEXT,
  disambiguation TEXT, country TEXT, area TEXT, begin_area TEXT, life_begin TEXT, life_end TEXT, ended INTEGER NOT NULL DEFAULT 0,
  genres TEXT, links TEXT, related TEXT, bio TEXT, bio_lang TEXT, bio_url TEXT, wikidata TEXT, lastfm_url TEXT,
  image INTEGER NOT NULL DEFAULT 0, image_src TEXT, backdrop INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS album_meta(album_id INTEGER PRIMARY KEY REFERENCES albums(id) ON DELETE CASCADE,
  mbid TEXT, kind TEXT, released TEXT, description TEXT, desc_lang TEXT, desc_url TEXT, tried INTEGER);
CREATE TABLE IF NOT EXISTS track_lyrics(track_id INTEGER PRIMARY KEY REFERENCES tracks(id) ON DELETE CASCADE,
  state INTEGER NOT NULL, fetched INTEGER NOT NULL, synced INTEGER NOT NULL DEFAULT 0, instrumental INTEGER NOT NULL DEFAULT 0,
  lyrics TEXT, source TEXT, ext_id TEXT);`);
// Musikvideor i musikbiblioteket (server/musicvideos.js): kopplade till artist och (om titeln matchar) låt.
// kind = video/live/lyrics/concert/interview/behindthescenes/other (Plex-suffixen); tag_artist/tag_title = filens taggar
// (matchningen görs om vid varje skanning utan ny ffprobe); thumb = 1 när stillbilden finns (/config/images/mv<id>.jpg).
db.exec(`CREATE TABLE IF NOT EXISTS music_videos(id INTEGER PRIMARY KEY, library_id INTEGER NOT NULL REFERENCES libraries(id) ON DELETE CASCADE,
  artist_id INTEGER REFERENCES artists(id) ON DELETE SET NULL, track_id INTEGER REFERENCES tracks(id) ON DELETE SET NULL,
  title TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'video', path TEXT NOT NULL UNIQUE, size INTEGER, mtime INTEGER, duration REAL,
  width INTEGER, height INTEGER, vcodec TEXT, tag_artist TEXT, tag_title TEXT, thumb INTEGER NOT NULL DEFAULT 0, added INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS music_videos_artist ON music_videos(artist_id);
CREATE INDEX IF NOT EXISTS music_videos_track ON music_videos(track_id);
CREATE INDEX IF NOT EXISTS music_videos_lib ON music_videos(library_id);`);
// Index för vanliga uppslag (kaskadborttagning, "Fortsätt titta", rensning av sessioner m.m.)
db.exec(`CREATE INDEX IF NOT EXISTS items_lib_added ON items(library_id, kind, added);
CREATE INDEX IF NOT EXISTS items_lib_sort ON items(library_id, kind, sort_title);
CREATE INDEX IF NOT EXISTS items_parent_se ON items(parent_id, season, episode);
DROP INDEX IF EXISTS items_parent;
CREATE INDEX IF NOT EXISTS items_tmdb ON items(tmdb_id);
CREATE INDEX IF NOT EXISTS items_kind_added ON items(kind, added);
CREATE INDEX IF NOT EXISTS items_src ON items(library_id, kind, src_name COLLATE NOCASE);
CREATE INDEX IF NOT EXISTS progress_item ON progress(item_id);
CREATE INDEX IF NOT EXISTS watchlist_item ON watchlist(item_id);
CREATE INDEX IF NOT EXISTS tp_track ON track_plays(track_id);
CREATE INDEX IF NOT EXISTS fav_track ON favorites(track_id);
CREATE INDEX IF NOT EXISTS pli_track ON playlist_items(track_id);
CREATE INDEX IF NOT EXISTS sessions_expires ON sessions(expires);
CREATE INDEX IF NOT EXISTS tracks_lib_added ON tracks(library_id, added);
CREATE INDEX IF NOT EXISTS scrobble_due ON scrobble_queue(due, next_try);
CREATE INDEX IF NOT EXISTS scrobble_user ON scrobble_queue(user_id, due);
CREATE INDEX IF NOT EXISTS cc_owner ON custom_collections(owner_id);
CREATE INDEX IF NOT EXISTS cci_item ON custom_collection_items(item_id);
CREATE INDEX IF NOT EXISTS calendar_ep_air ON calendar_episodes(air_date);
CREATE INDEX IF NOT EXISTS album_stars_album ON album_stars(album_id);
CREATE INDEX IF NOT EXISTS artist_stars_artist ON artist_stars(artist_id);
CREATE INDEX IF NOT EXISTS albums_lib_sort ON albums(library_id, sort_title);
CREATE INDEX IF NOT EXISTS tracks_artist ON tracks(artist_id);
CREATE INDEX IF NOT EXISTS sonic_ver ON track_sonic(ver);
CREATE INDEX IF NOT EXISTS plays_ts ON plays(ts);
CREATE INDEX IF NOT EXISTS plays_user ON plays(user_id, ts);
CREATE INDEX IF NOT EXISTS plays_item ON plays(item_id);
CREATE INDEX IF NOT EXISTS plays_show ON plays(show_id);
CREATE INDEX IF NOT EXISTS webhooks_user ON webhooks(user_id);
CREATE INDEX IF NOT EXISTS whq_due ON webhook_queue(next_try);
CREATE INDEX IF NOT EXISTS whq_hook ON webhook_queue(hook_id, id);
CREATE INDEX IF NOT EXISTS whlog_hook ON webhook_log(hook_id, id);
CREATE INDEX IF NOT EXISTS artist_meta_mbid ON artist_meta(mbid);`);

// Feedback och felrapporter (server/support.js): ärenden som användare skickar från webben. status = pending (väntar på
// administratörens granskning), approved (godkänt – syns för teamet via /api/v1/support), working, needinfo, fixed
// (version = åtgärdat i) eller rejected. kind = 'bug' (fel) | 'idea' (förslag eller synpunkt), area = vad det gäller (AREAS i support.js).
// title/text = det användaren skrev, out_title/out_text = administratörens ändrade text (NULL = oförändrad) – det är
// den som lämnar servern. context = teknisk information som JSON (NULL = inget bifogas; aldrig IP-adresser),
// thread = JSON-lista med teamets svar och svaren på dem. Raderna följer kontot (export och radering, privacy.js).
db.exec(`CREATE TABLE IF NOT EXISTS support_tickets(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  by_admin INTEGER NOT NULL DEFAULT 0, kind TEXT NOT NULL DEFAULT 'bug', area TEXT NOT NULL DEFAULT 'annat', title TEXT, text TEXT NOT NULL,
  out_title TEXT, out_text TEXT, context TEXT, status TEXT NOT NULL DEFAULT 'pending', version TEXT, thread TEXT NOT NULL DEFAULT '[]',
  created INTEGER NOT NULL, updated INTEGER NOT NULL, reviewed INTEGER);
CREATE INDEX IF NOT EXISTS support_user ON support_tickets(user_id, created);
CREATE INDEX IF NOT EXISTS support_status ON support_tickets(status, updated);`);
// Senaste uppdateringen från teamet eller en administratör för den som rapporterade (JSON { status, text, ts, version? })
// och om den är oläst (1 tills den som rapporterade öppnat ärendet). Äldre databaser får kolumnerna här.
addCol('support_tickets', 'news', 'TEXT');
addCol('support_tickets', 'unread', 'INTEGER NOT NULL DEFAULT 0');

// Push-notiser till apparna (server/push.js): en rad per enhet. user_id = profilen som är inloggad på enheten (profiler
// är egna användare) och får notiserna, sid = inloggningen (sessions.rowid) som registrerade token – den tas bort när
// inloggningen avslutas (utloggning, profilbyte, borttagen enhet). token = enhetens APNs-token (hex, unik: byts
// användare på enheten flyttas den), env = 'production' | 'sandbox' (Xcode-byggen), platform = 'ios' | 'ipados',
// lang = enhetens språk när profilen inte valt något. Följer kontot (ON DELETE CASCADE, export utan token i privacy.js).
db.exec(`CREATE TABLE IF NOT EXISTS push_devices(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  sid INTEGER, token TEXT NOT NULL UNIQUE, env TEXT NOT NULL DEFAULT 'production', platform TEXT NOT NULL DEFAULT 'ios', app_version TEXT,
  lang TEXT, created INTEGER NOT NULL, last_seen INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS push_user ON push_devices(user_id);
CREATE INDEX IF NOT EXISTS push_sid ON push_devices(sid);`);

// Musikkön per användare/profil (server/musicqueue.js): låtarnas id i köns ordning (JSON), platsen, positionen,
// upprepning och låtradions start (JSON). En rad per användare; följer kontot (export och radering, privacy.js).
db.exec(`CREATE TABLE IF NOT EXISTS music_queue(user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  tracks TEXT NOT NULL, idx INTEGER NOT NULL DEFAULT 0, pos REAL NOT NULL DEFAULT 0, rep INTEGER NOT NULL DEFAULT 0, radio TEXT,
  updated INTEGER NOT NULL);`);
// Boken eller poddavsnittet som spelades sist i stället för musik (JSON { kind, id }); positionen är profilens framsteg
addCol('music_queue', 'spoken', 'TEXT');
// Appen som sparade kön sist (Subsonic: savePlayQueue → changedBy i getPlayQueue); NULL = BraXhn TV själv
addCol('music_queue', 'client', 'TEXT');
// Bokmärken från musikappar (Subsonic createBookmark/getBookmarks): en position (ms) per låt och profil
db.exec(`CREATE TABLE IF NOT EXISTS subsonic_bookmarks(user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  track_id INTEGER NOT NULL REFERENCES tracks(id) ON DELETE CASCADE, position INTEGER NOT NULL, comment TEXT,
  created INTEGER NOT NULL, changed INTEGER NOT NULL, PRIMARY KEY(user_id, track_id));`);

// Originaltitel från TMDB (sökbar: "Le Fabuleux Destin d'Amélie Poulain" hittar Amélie)
addCol('items', 'original_title', 'TEXT');

// Flera mappar per bibliotek (server/libpaths.js): alla mappar i ordning. Saknas rader gäller libraries.path,
// som alltid är den första mappen (apparna och äldre versioner läser bara den).
db.exec(`CREATE TABLE IF NOT EXISTS library_paths(library_id INTEGER NOT NULL REFERENCES libraries(id) ON DELETE CASCADE,
  path TEXT NOT NULL, pos INTEGER NOT NULL, PRIMARY KEY(library_id, path));`);
// Lokal metadata (server/localmeta.js): nfo = 1 läser Kodi/Jellyfin-NFO, home_video = 1 är hemvideor (ingen TMDB,
// titel från filnamnet, datum från filen, mappar som navigering)
addCol('libraries', 'nfo', 'INTEGER NOT NULL DEFAULT 1');
addCol('libraries', 'home_video', 'INTEGER NOT NULL DEFAULT 0');
// items.nfo = den tolkade NFO-filen (JSON), nfo_sig = fil|ändringstid|storlek, local_img = JSON typ → signatur för lokala bilder
addCol('items', 'nfo', 'TEXT');
addCol('items', 'nfo_sig', 'TEXT');
addCol('items', 'local_img', 'TEXT');
addCol('items', 'studio', 'TEXT');
addCol('items', 'premiered', 'TEXT');
addCol('items', 'imdb_id', 'TEXT');
// Hemvideor: inspelningsdatum (unix-sekunder) och mappen relativt biblioteksmappen ('' = direkt i mappen)
addCol('items', 'taken', 'INTEGER');
addCol('items', 'folder', 'TEXT');
db.exec('CREATE INDEX IF NOT EXISTS items_folder ON items(library_id, folder)');
// Bibliotekens filter (server/libfilter.js): ljud-/undertextspråk (',sv,en,'), flest ljudkanaler och Atmos/DTS:X per fil,
// räknade ur streams och undertextfilerna. f_v = beräkningens version, NULL = räknas om (utlösaren nedan när filen ändras).
addCol('items', 'f_alang', 'TEXT');
addCol('items', 'f_slang', 'TEXT');
addCol('items', 'f_ach', 'INTEGER');
addCol('items', 'f_atmos', 'INTEGER');
addCol('items', 'f_v', 'INTEGER');
// Det som väntar på omräkning (refreshFacets, pendingCount): indexet är på f_v – ett delindex på id (radnumret) väljer
// SQLite aldrig, och då gick varje omgång igenom hela items från början (65 000 avsnitt: 8 s i stället för 3,4 s).
// Det gamla items_facets_todo tas bort i versionsmigreringen 8.
db.exec(`CREATE INDEX IF NOT EXISTS items_fv_todo ON items(f_v) WHERE f_v IS NULL AND path IS NOT NULL;
CREATE TRIGGER IF NOT EXISTS items_facets_upd AFTER UPDATE OF streams, path ON items WHEN NEW.f_v IS NOT NULL
BEGIN UPDATE items SET f_v=NULL WHERE id=NEW.id; END;`);
// Smarta samlingar (server/customcollections.js): kind 'smart' = innehållet räknas fram vid visning ur def
// (JSON { library, query } – bibliotekets filter som adressdel, libfilter.js); 'manual' = titlarna i custom_collection_items
addCol('custom_collections', 'kind', "TEXT NOT NULL DEFAULT 'manual'");
addCol('custom_collections', 'def', 'TEXT');
// Fotobibliotek (server/photos.js). libraries.kids = 1: barnprofiler får se biblioteket (foton har ingen åldersgräns,
// standard nej). photos: en rad per bild eller videoklipp. taken = när bilden togs som lokal väggklocka räknad som
// UTC-sekunder (EXIF har ingen tidszon – 14:05 i Stockholm sparas som 14:05 UTC), day = 'YYYY-MM-DD' och md = 'MM-DD'
// ur samma tid (tidslinjen och "Den här dagen"). folder = mappen relativt biblioteksmappen ('' = direkt i den).
// width/height = så som bilden visas (efter orientation), orientation = EXIF 1–8 (tillämpas när miniatyrer görs).
// item_id = videoklippets rad i items (spelas med den vanliga spelaren). thumb 0 = miniatyren inte gjord, 1 = klar,
// 2 = gick inte; color = platshållarfärg ('#rrggbb'). Favoriter per profil i photo_favorites.
addCol('libraries', 'kids', 'INTEGER NOT NULL DEFAULT 0');
db.exec(`CREATE TABLE IF NOT EXISTS photos(id INTEGER PRIMARY KEY, library_id INTEGER NOT NULL REFERENCES libraries(id) ON DELETE CASCADE,
  path TEXT NOT NULL, folder TEXT NOT NULL DEFAULT '', name TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'image', format TEXT,
  item_id INTEGER REFERENCES items(id) ON DELETE SET NULL, size INTEGER, mtime INTEGER, taken INTEGER NOT NULL, day TEXT NOT NULL, md TEXT NOT NULL,
  width INTEGER, height INTEGER, orientation INTEGER NOT NULL DEFAULT 1, duration REAL, make TEXT, model TEXT, lens TEXT,
  fnumber REAL, exposure REAL, iso INTEGER, focal REAL, focal35 INTEGER, lat REAL, lon REAL, alt REAL,
  thumb INTEGER NOT NULL DEFAULT 0, color TEXT, added INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS photo_favorites(user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  photo_id INTEGER NOT NULL REFERENCES photos(id) ON DELETE CASCADE, created INTEGER NOT NULL, PRIMARY KEY(user_id, photo_id));
CREATE UNIQUE INDEX IF NOT EXISTS photos_path ON photos(library_id, path);
CREATE INDEX IF NOT EXISTS photos_taken ON photos(library_id, taken);
CREATE INDEX IF NOT EXISTS photos_day ON photos(library_id, day);
CREATE INDEX IF NOT EXISTS photos_md ON photos(md, library_id);
CREATE INDEX IF NOT EXISTS photos_folder ON photos(library_id, folder);
CREATE INDEX IF NOT EXISTS photos_thumb ON photos(thumb);
CREATE INDEX IF NOT EXISTS photos_item ON photos(item_id);
CREATE INDEX IF NOT EXISTS photo_fav_photo ON photo_favorites(photo_id);`);
// Egna betyg (server/ratings.js) per profil: value = antal halva stjärnor (2–10 = 1–5 stjärnor i halva steg). Titlar
// (film, serie, avsnitt – filmversioner på huvudraden), album och låtar i var sin tabell så att betyget försvinner med raden.
db.exec(`CREATE TABLE IF NOT EXISTS item_ratings(user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE, value INTEGER NOT NULL CHECK(value BETWEEN 1 AND 10), updated INTEGER NOT NULL, PRIMARY KEY(user_id, item_id));
CREATE TABLE IF NOT EXISTS album_ratings(user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  album_id INTEGER NOT NULL REFERENCES albums(id) ON DELETE CASCADE, value INTEGER NOT NULL CHECK(value BETWEEN 1 AND 10), updated INTEGER NOT NULL, PRIMARY KEY(user_id, album_id));
CREATE TABLE IF NOT EXISTS track_ratings(user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  track_id INTEGER NOT NULL REFERENCES tracks(id) ON DELETE CASCADE, value INTEGER NOT NULL CHECK(value BETWEEN 1 AND 10), updated INTEGER NOT NULL, PRIMARY KEY(user_id, track_id));
CREATE INDEX IF NOT EXISTS item_ratings_item ON item_ratings(item_id);
CREATE INDEX IF NOT EXISTS album_ratings_album ON album_ratings(album_id);
CREATE INDEX IF NOT EXISTS track_ratings_track ON track_ratings(track_id);
CREATE TABLE IF NOT EXISTS trailers(id INTEGER PRIMARY KEY, item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  library_id INTEGER NOT NULL REFERENCES libraries(id) ON DELETE CASCADE, path TEXT NOT NULL UNIQUE, size INTEGER, mtime INTEGER, added INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS trailers_item ON trailers(item_id);`);
// Extramaterial (server/trailers.js): tabellen trailers har även featurettes, borttagna scener, intervjuer …
// kind = typen (EXTRA_TYPES), title = namnet ur filen (NULL = typens namn, numreras vid visning)
addCol('trailers', 'kind', "TEXT NOT NULL DEFAULT 'trailer'");
addCol('trailers', 'title', 'TEXT');
// Temamusik: items.theme = theme.mp3/theme.m4a i filmens/seriens mapp (skannern), users.theme_music = val per profil (JSON)
addCol('items', 'theme', 'TEXT');
addCol('users', 'theme_music', 'TEXT');
// Synkade undertexter (server/subsync.js): per titel och undertextfil (sub = '<källa>:<filnamn>'). shift/ratio läggs på
// när undertexten skickas (t' = t · ratio + shift); auto_* = senaste automatiska resultat (cache per ljudspår och filversion)
db.exec(`CREATE TABLE IF NOT EXISTS sub_sync(item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE, sub TEXT NOT NULL,
  sub_mtime INTEGER, shift REAL NOT NULL DEFAULT 0, ratio REAL NOT NULL DEFAULT 1, auto_shift REAL, auto_ratio REAL, auto_score REAL,
  auto_audio TEXT, auto_mtime INTEGER, updated INTEGER NOT NULL, PRIMARY KEY(item_id, sub));`);
// Automatiskt hämtade undertexter (server/autosubs.js): en rad per nedladdad fil (file = filnamnet i subs/<id>/).
// exact = filhash-träff (behöver ingen synk); sync = null (exakt), 'queued', 'running', 'done', 'unsure' (ingen säker
// förskjutning hittades – filen behålls men märks) eller 'error'; via = 'scan' (skanningen) eller 'play' (uppspelning).
db.exec(`CREATE TABLE IF NOT EXISTS sub_fetched(item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE, file TEXT NOT NULL,
  lang TEXT, exact INTEGER NOT NULL DEFAULT 0, via TEXT NOT NULL DEFAULT 'scan', sync TEXT, note TEXT, at INTEGER NOT NULL,
  PRIMARY KEY(item_id, file));`);
// source = källan i källkedjan (server/subsources.js): 'opensubtitles', 'subdl' eller 'podnapisi' (NULL = före kedjan, OpenSubtitles)
addCol('sub_fetched', 'source', 'TEXT');
// Repliksökning (server/sublines.js): en rad per indexerad undertext (sub = 'e<strömindex>' för inbäddade spår, annars
// '<källa>:<filnamn>' som i sub_sync), sig = filens version (ändras den indexeras undertexten om), fmtime = filens mtime
// för att känna igen en giltig rad i sub_sync, state 1 = klar, 2 = misslyckad. sub_lines = replikerna (oförskjutna tider,
// synken läggs på vid sökning), norm = normaliserad text – bara när FTS5 saknas (reserv med LIKE). Allt försvinner med
// titeln (kaskad) och sub_fts följer sub_lines via utlösare.
db.exec(`CREATE TABLE IF NOT EXISTS sub_index(item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE, sub TEXT NOT NULL,
  sig TEXT NOT NULL, fmtime INTEGER, lang TEXT, label TEXT, lines INTEGER NOT NULL DEFAULT 0, state INTEGER NOT NULL DEFAULT 1, error TEXT,
  updated INTEGER NOT NULL, PRIMARY KEY(item_id, sub));
CREATE TABLE IF NOT EXISTS sub_lines(id INTEGER PRIMARY KEY, item_id INTEGER NOT NULL, sub TEXT NOT NULL, s REAL NOT NULL, e REAL NOT NULL,
  text TEXT NOT NULL, norm TEXT, FOREIGN KEY(item_id, sub) REFERENCES sub_index(item_id, sub) ON DELETE CASCADE);
CREATE INDEX IF NOT EXISTS sub_lines_item ON sub_lines(item_id, sub, s);`);
// Hälsokontroll av biblioteket (server/health.js). health_files: en rad per kontrollerad fil – sig = filens mtime:storlek,
// sub_sig = undertextfilernas version, ver = kontrollernas version (ändras något kontrolleras filen om). health_issues:
// fynden, unika per titel, typ och nyckel (spår, säsong …); detail = JSON, sig = vad fyndet gällde – ignored och action
// gäller så länge sig är densamma. lang_overrides: rättad språkmärkning per spår (track = 'a<index>' ljud, 'e<index>'
// inbäddad undertext, '<källa>:<filnamn>' undertextfil; sig = filens mtime:storlek när den rättades) – stream.js lägger
// den på spåren, filerna skrivs aldrig om. Allt försvinner med titeln (kaskad).
db.exec(`CREATE TABLE IF NOT EXISTS health_files(item_id INTEGER PRIMARY KEY REFERENCES items(id) ON DELETE CASCADE, sig TEXT NOT NULL,
  sub_sig TEXT, ver INTEGER NOT NULL DEFAULT 0, checked INTEGER NOT NULL, ms INTEGER);
CREATE TABLE IF NOT EXISTS health_issues(id INTEGER PRIMARY KEY, item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  kind TEXT NOT NULL, key TEXT NOT NULL DEFAULT '', severity TEXT NOT NULL DEFAULT 'warn', detail TEXT, sig TEXT, found INTEGER NOT NULL,
  ignored INTEGER NOT NULL DEFAULT 0, action TEXT, action_at INTEGER, UNIQUE(item_id, kind, key));
CREATE TABLE IF NOT EXISTS lang_overrides(item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE, track TEXT NOT NULL,
  lang TEXT NOT NULL, orig TEXT, sig TEXT, created INTEGER NOT NULL, PRIMARY KEY(item_id, track));`);
// Familjefilter (server/familyfilter.js): users.family_filter = profilens läge ('off'/'mute'/'skip', NULL = standard).
// skip_scenes: scener att hoppa över per fil (items.id för versionen), s/e i sekunder; scope 'me' (profilen), 'household'
// (hushållet = huvudkontot household och dess profiler) eller 'all' (administratören). Försvinner med titeln/profilen.
addCol('users', 'family_filter', 'TEXT');
db.exec(`CREATE TABLE IF NOT EXISTS skip_scenes(id INTEGER PRIMARY KEY, item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  user_id INTEGER REFERENCES users(id) ON DELETE CASCADE, household INTEGER, scope TEXT NOT NULL DEFAULT 'me', s REAL NOT NULL, e REAL NOT NULL,
  label TEXT, created INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS skip_scenes_item ON skip_scenes(item_id);`);
/** Finns FTS5 i den här SQLite-versionen? (Nodes inbyggda SQLite har det; annars söker sublines.js med LIKE).
 *  SUBINDEX_FTS=0 provar reserven (tester). */
export const FTS5 = (() => {
  try {
    if (process.env.SUBINDEX_FTS === '0') throw new Error('avstängd (SUBINDEX_FTS=0)');
    db.exec(`CREATE VIRTUAL TABLE IF NOT EXISTS sub_fts USING fts5(text, content='sub_lines', content_rowid='id', tokenize='unicode61 remove_diacritics 0');
CREATE TRIGGER IF NOT EXISTS sub_lines_ai AFTER INSERT ON sub_lines BEGIN INSERT INTO sub_fts(rowid, text) VALUES(new.id, new.text); END;
CREATE TRIGGER IF NOT EXISTS sub_lines_ad AFTER DELETE ON sub_lines BEGIN INSERT INTO sub_fts(sub_fts, rowid, text) VALUES('delete', old.id, old.text); END;`);
    return true;
  } catch (e) {
    try { db.exec('DROP TRIGGER IF EXISTS sub_lines_ai; DROP TRIGGER IF EXISTS sub_lines_ad;'); } catch {}
    console.warn('[db] FTS5 saknas – repliksökningen använder en enklare sökning:', e.message); return false;
  }
})();

// Nya bibliotekstyper: libraries.type får även 'photo' (fotobibliotek, server/photos.js, user_version 6) och 'ebook'
// (e-böcker och serietidningar, server/ebooks.js, user_version 7). SQLite kan inte ändra en CHECK-begränsning, så
// tabellen byggs om med samma kolumner (även de som addCol lagt till) och alla rader. Främmande nycklar stängs av under
// ombyggnaden – annars skulle DROP TABLE ta bort alla titlar, låtar och böcker (ON DELETE CASCADE) – och kontrolleras
// efteråt i samma transaktion. Körs en gång per typ och bara om CHECK-listan saknar typen.
function allowLibraryType(type) {
  const sql = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='libraries'").get().sql;
  if (sql.includes(`'${type}'`)) return;
  const check = /CHECK\s*\(\s*type\s+IN\s*\(([^)]*)\)\s*\)/i.exec(sql);
  if (!check) throw new Error('[db] libraries: hittar inte typbegränsningen');
  const newSql = sql.replace(check[0], `CHECK(type IN(${check[1].trim()},'${type}'))`).replace(/^CREATE TABLE\s+("?)libraries\1/i, 'CREATE TABLE libraries_new');
  const names = db.prepare('PRAGMA table_info(libraries)').all().map(c => `"${c.name.replace(/"/g, '""')}"`).join(',');
  const before = db.prepare('SELECT COUNT(*) AS n FROM libraries').get().n;
  db.exec('PRAGMA foreign_keys=OFF');
  try {
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec(`DROP TABLE IF EXISTS libraries_new; ${newSql}; INSERT INTO libraries_new(${names}) SELECT ${names} FROM libraries;
        DROP TABLE libraries; ALTER TABLE libraries_new RENAME TO libraries;`);
      if (db.prepare('SELECT COUNT(*) AS n FROM libraries').get().n !== before) throw new Error('antalet bibliotek stämmer inte');
      const broken = db.prepare('PRAGMA foreign_key_check').all();
      if (broken.length) throw new Error(`${broken.length} brutna främmande nycklar (${[...new Set(broken.map(b => b.table))].join(', ')})`);
      db.exec('COMMIT');
    } catch (e) { try { db.exec('ROLLBACK'); } catch {} throw e; }
  } finally { db.exec('PRAGMA foreign_keys=ON'); }
}
// Redigerad metadata (server/itemmeta.js): locked = JSON fält → administratörens värde för låsta fält, img_locked = JSON
// bildtyp → 'tmdb:<sökväg>' | 'upload' för vald/uppladdad bild, logo = 1 när titeln har en logotyp (<id>-logo.png).
// Utlösaren skriver tillbaka de låsta värdena efter varje ändring av fälten, så att ingen väg (TMDB, NFO, filnamnet,
// en äldre programversion) kan skriva över dem. SQLite kör inte om utlösaren för sin egen UPDATE (recursive_triggers av).
addCol('items', 'tagline', 'TEXT');
addCol('items', 'locked', 'TEXT');
addCol('items', 'img_locked', 'TEXT');
addCol('items', 'logo', 'INTEGER NOT NULL DEFAULT 0');
// Matchningen (scanner.js refreshItem, match.js matchDetail): match_score = poängen för den valda TMDB-träffen (NULL = matchad av
// en äldre version), match_unsure = 1 när träffen är osäker, match_cands = JSON med förslag [{ id, title, year, score }] (även för
// omatchade). src_alias = JSON med fler mappnycklar (src_name) för en serie som slagits ihop av två mappar. abs_alt = numret i
// "Serie 103" (S01E03 eller absolut 103 – avgörs mot TMDB), segment = 'a'/'b' för "03a"/"03b" (tecknade serier med delavsnitt).
addCol('items', 'match_score', 'REAL');
addCol('items', 'match_unsure', 'INTEGER NOT NULL DEFAULT 0');
addCol('items', 'match_cands', 'TEXT');
addCol('items', 'src_alias', 'TEXT');
addCol('items', 'abs_alt', 'INTEGER');
addCol('items', 'segment', 'TEXT');
// Speltid från TMDB i minuter (filmens runtime, seriens vanliga avsnittslängd, avsnittets runtime) – visas före start när
// filens längd (duration, ffprobe) saknas. Fylls i nästa gång metadata hämtas (shape i http/context.js: runtime/episodeRuntime).
addCol('items', 'tmdb_runtime', 'INTEGER');
// Filen saknas sedan (Unix-sekunder): skanningen hittade den inte. Raden står kvar dold (listor, sök) med framsteg, sedd,
// Min lista och betyg, och tar tillbaka allt när filen kommer tillbaka. Tas bort efter missing_keep_days (förval 30) eller
// när administratören väljer det (Hälsokontroll). NULL = filen finns. Delindex: bara de saknade (räkning, rensning).
addCol('items', 'missing_since', 'INTEGER');
db.exec('CREATE INDEX IF NOT EXISTS items_missing ON items(library_id, missing_since) WHERE missing_since IS NOT NULL');
// TMDB:s villkor: uppgifter och bilder från TMDB sparas högst sex månader (server/tmdbstore.js förnyar och rensar).
//   items.tmdb_fetched        när titelns TMDB-uppgifter hämtades (Unix-sekunder; för en serie den äldsta avsnittsbilden
//                             från TMDB). NULL = inget från TMDB. Avsnitten följer sin serie.
//   items.thumb_tmdb          1 = miniatyren är TMDB:s bild, 0 = egen (ur filen), NULL = okänt (äldre rader)
//   collections.fetched       när samlingen hämtades från TMDB
//   calendar_shows.ok_at      när sändningsdatumen senast hämtades utan fel (fetched ändras även vid fel)
// Befintliga rader räknas som hämtade när kolumnen läggs till, så att inget rensas direkt efter uppgraderingen.
{
  const t0 = Math.floor(Date.now() / 1000);
  if (!cols('items').has('tmdb_fetched')) {
    addCol('items', 'tmdb_fetched', 'INTEGER');
    db.prepare("UPDATE items SET tmdb_fetched=? WHERE kind IN ('movie','show') AND tmdb_id IS NOT NULL AND meta_done=1").run(t0);
  }
  addCol('items', 'thumb_tmdb', 'INTEGER');
  if (!cols('collections').has('fetched')) { addCol('collections', 'fetched', 'INTEGER'); db.prepare('UPDATE collections SET fetched=?').run(t0); }
  if (!cols('calendar_shows').has('ok_at')) { addCol('calendar_shows', 'ok_at', 'INTEGER'); db.exec('UPDATE calendar_shows SET ok_at=fetched WHERE error IS NULL AND fetched > 0'); }
  db.exec("CREATE INDEX IF NOT EXISTS items_tmdb_fetched ON items(tmdb_fetched) WHERE tmdb_fetched IS NOT NULL AND kind IN ('movie','show')");
}
// Film delad i flera filer (cd1/cd2, server/stacks.js): del 1 är filmen och har hela filmens längd i duration; övriga
// delar pekar på del 1 med stack_of (och på filmens huvudrad med version_of, så att de inte syns i listor).
//   items.part      delens nummer (1, 2 …) när filen hör till en komplett delad film, annars NULL
//   items.stack_of  del 1:s id för del 2, 3 …
//   items.part_dur  filens egen längd (ffprobe); duration är hela filmens längd för del 1
// Profilens val av version per film (titelsidan, Fortsätt titta): version_pick, item_id = filmens huvudrad.
if (!cols('items').has('part_dur')) {
  addCol('items', 'part_dur', 'REAL');
  db.exec("UPDATE items SET part_dur=duration WHERE kind='movie'");
}
addCol('items', 'part', 'INTEGER');
addCol('items', 'stack_of', 'INTEGER REFERENCES items(id) ON DELETE SET NULL');
db.exec('CREATE INDEX IF NOT EXISTS items_stack ON items(stack_of) WHERE stack_of IS NOT NULL');
db.exec(`CREATE TABLE IF NOT EXISTS version_pick(user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE, version_id INTEGER NOT NULL, updated INTEGER NOT NULL,
  PRIMARY KEY(user_id, item_id))`);
/** Villkoret "filen finns" för titeln i (ageFilter i http/context.js lägger till det i alla listfrågor) */
export const NOT_MISSING = ' AND i.missing_since IS NULL';
{
  const F = ['title', 'sort_title', 'original_title', 'year', 'released', 'premiered', 'overview', 'genres', 'studio', 'cert', 'age', 'rating', 'tagline', 'season', 'episode'];
  const set = F.map(f => `${f}=CASE WHEN json_type(NEW.locked,'$.${f}') IS NULL THEN ${f} ELSE json_extract(NEW.locked,'$.${f}') END`).join(', ');
  const sql = `CREATE TRIGGER items_locked_upd AFTER UPDATE OF ${F.join(', ')}, locked ON items WHEN NEW.locked IS NOT NULL AND json_valid(NEW.locked)
BEGIN UPDATE items SET ${set} WHERE id=NEW.id; END`;
  // Skapas om bara när listan ändrats (en andra start ska inte ändra databasen)
  if (db.prepare("SELECT sql FROM sqlite_master WHERE type='trigger' AND name='items_locked_upd'").get()?.sql !== sql) db.exec(`DROP TRIGGER IF EXISTS items_locked_upd; ${sql};`);
}

// Inspelning (server/dvr.js). Tabellerna skapades tidigare i dvr.js – CREATE IF NOT EXISTS här rör inte befintliga.
// Serieregler: priority (högre vinner när tunrarna inte räcker), pad_before/pad_after (s, NULL = serverns inställning),
// days (bitmask sön=1 … lör=64, NULL = alla dagar), time_from/time_to (minuter efter midnatt, lokal tid; time_to <
// time_from = över midnatt), skip_library (hoppa över avsnitt som redan finns i ett seriebibliotek), format
// (mp4|mkv|ts, NULL = inställningen), transcode (auto|always|never, NULL = inställningen), enabled (pausad = 0).
// Inspelningar: samma priority/padding/format/transcode (från regeln eller valda vid bokningen), is_new (guidens
// "nytt"-flagga), keep_forever (rensas aldrig av "behåll senaste N"), parts (JSON [{ f, from, to }]: delarna när
// strömmen bröts eller servern startades om mitt i – läggs ihop i efterbearbetningen), gap (sekunder som saknas).
db.exec(`CREATE TABLE IF NOT EXISTS dvr_rules(id INTEGER PRIMARY KEY, title TEXT NOT NULL, channel_id INTEGER REFERENCES channels(id) ON DELETE CASCADE,
  new_only INTEGER NOT NULL DEFAULT 1, keep INTEGER NOT NULL DEFAULT 0, created_by INTEGER, created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS recordings(id INTEGER PRIMARY KEY, channel_id INTEGER REFERENCES channels(id) ON DELETE SET NULL, channel_name TEXT,
  program_id INTEGER, rule_id INTEGER REFERENCES dvr_rules(id) ON DELETE SET NULL, title TEXT NOT NULL, subtitle TEXT, description TEXT,
  season INTEGER, episode INTEGER, start INTEGER NOT NULL, stop INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'scheduled',
  file TEXT, size INTEGER, duration REAL, error TEXT, created_by INTEGER, created INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS rec_start ON recordings(status, start);`);
for (const t of ['dvr_rules', 'recordings']) {
  addCol(t, 'priority', 'INTEGER NOT NULL DEFAULT 0');
  addCol(t, 'pad_before', 'INTEGER');
  addCol(t, 'pad_after', 'INTEGER');
  addCol(t, 'format', 'TEXT');
  addCol(t, 'transcode', 'TEXT');
}
addCol('dvr_rules', 'days', 'INTEGER');
addCol('dvr_rules', 'time_from', 'INTEGER');
addCol('dvr_rules', 'time_to', 'INTEGER');
addCol('dvr_rules', 'skip_library', 'INTEGER NOT NULL DEFAULT 1');
addCol('dvr_rules', 'enabled', 'INTEGER NOT NULL DEFAULT 1');
addCol('recordings', 'is_new', 'INTEGER');
addCol('recordings', 'keep_forever', 'INTEGER NOT NULL DEFAULT 0');
addCol('recordings', 'parts', 'TEXT');
addCol('recordings', 'gap', 'INTEGER');
addCol('recordings', 'gap_start', 'INTEGER'); // av gap: sekunder som saknas i början (inspelningen startade sent)
// Blanda en serie (server/serieshuffle.js): framsteg från en blandad uppspelning (1) räknas inte i Fortsätt titta
addCol('progress', 'shuffled', 'INTEGER NOT NULL DEFAULT 0');
db.exec('CREATE INDEX IF NOT EXISTS rec_rule ON recordings(rule_id, status)');
// Diskrådgivaren (server/shrink.js): ett jobb per omkodning till HEVC/AV1. status queued → running → done | rejected
// (kvaliteten räckte inte, originalet behålls) | failed | cancelled | restored. src_path/src_size = originalet,
// dst_path = den nya filen, tmp_path = kandidaten medan den skrivs, trash_path/trash_until = originalet i papperskorgen och
// när det tas bort. item_id blir NULL om titeln försvinner – papperskorgen rensas ändå.
db.exec(`CREATE TABLE IF NOT EXISTS shrink_jobs(id INTEGER PRIMARY KEY, item_id INTEGER REFERENCES items(id) ON DELETE SET NULL, title TEXT,
  codec TEXT NOT NULL, encoder TEXT, status TEXT NOT NULL DEFAULT 'queued', created INTEGER NOT NULL, started INTEGER, finished INTEGER,
  src_path TEXT, src_size INTEGER, dst_path TEXT, tmp_path TEXT, out_size INTEGER, metric TEXT, score REAL, scores TEXT, error TEXT,
  trash_path TEXT, trash_until INTEGER, created_by INTEGER);
CREATE INDEX IF NOT EXISTS shrink_jobs_status ON shrink_jobs(status, id);
CREATE INDEX IF NOT EXISTS shrink_jobs_item ON shrink_jobs(item_id);
CREATE INDEX IF NOT EXISTS shrink_jobs_trash ON shrink_jobs(trash_until) WHERE trash_path IS NOT NULL;`);
// Enkel inloggning (server/sso.js): sso_providers = OIDC-/LDAP-leverantörer (config = JSON utan hemligheter, secret =
// klienthemligheten/tjänstekontots lösenord krypterat med /config/sso.key, trust_mfa = leverantören sköter 2FA),
// sso_links = användaren hos leverantören (subject = OIDC sub, LDAP entryUUID/objectGUID/DN) → konto; managed = kontot
// skapades av leverantören och får roll/bibliotek från grupperna. users.email = e-post från leverantören (eller NULL).
addCol('users', 'email', 'TEXT');
db.exec(`CREATE TABLE IF NOT EXISTS sso_providers(id INTEGER PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN('oidc','ldap')), name TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1, config TEXT NOT NULL DEFAULT '{}', secret TEXT, trust_mfa INTEGER NOT NULL DEFAULT 0, sort INTEGER NOT NULL DEFAULT 0,
  created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS sso_links(provider_id INTEGER NOT NULL REFERENCES sso_providers(id) ON DELETE CASCADE, subject TEXT NOT NULL,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, managed INTEGER NOT NULL DEFAULT 0, email TEXT, username TEXT,
  created INTEGER NOT NULL, last_login INTEGER, PRIMARY KEY(provider_id, subject));
CREATE INDEX IF NOT EXISTS sso_links_user ON sso_links(user_id);`);
// E-post (server/email.js, valfritt): users.email_verified = adressen är bekräftad (bara bekräftade adresser får mejl;
// adresser från enkel inloggning räknas som bekräftade – leverantören har kontrollerat dem), email_pending = ny adress
// som väntar på bekräftelse (länken i mejlet), email_prefs = vad användaren vill ha (JSON, email.js DEFAULT_PREFS),
// email_digest_at = när sammanfattningen av nya filmer och serier senast gjordes. Befintliga adresser (från enkel
// inloggning) markeras bekräftade en gång, när kolumnen läggs till.
if (!cols('users').has('email_verified')) {
  addCol('users', 'email_verified', 'INTEGER NOT NULL DEFAULT 0');
  db.exec('UPDATE users SET email_verified=1 WHERE email IS NOT NULL');
}
addCol('users', 'email_pending', 'TEXT');
addCol('users', 'email_prefs', 'TEXT');
addCol('users', 'email_digest_at', 'INTEGER');
// email_tokens: engångslänkar för lösenordsåterställning (kind 'reset') och bekräftelse av adress ('verify', email = den
// nya adressen) – bara SHA-256 av token sparas. email_queue: mejl som väntar på att skickas (nya försök med paus,
// email.js); secret = hela meddelandet (MIME) – det kan innehålla en engångslänk och tas därför aldrig med i exporten.
// invites.email = adressen inbjudan skickades till (kontot får den som bekräftad adress när inbjudan används).
db.exec(`CREATE TABLE IF NOT EXISTS email_tokens(token_hash TEXT PRIMARY KEY, kind TEXT NOT NULL, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  email TEXT, created INTEGER NOT NULL, expires INTEGER NOT NULL, used_at INTEGER);
CREATE INDEX IF NOT EXISTS email_tokens_user ON email_tokens(user_id, kind);
CREATE TABLE IF NOT EXISTS email_queue(id INTEGER PRIMARY KEY, kind TEXT NOT NULL, user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  to_addr TEXT NOT NULL, subject TEXT, secret TEXT NOT NULL, created INTEGER NOT NULL, tries INTEGER NOT NULL DEFAULT 0, next_try INTEGER NOT NULL, error TEXT);
CREATE INDEX IF NOT EXISTS email_queue_next ON email_queue(next_try);`);
addCol('invites', 'email', 'TEXT');
// Import av tittarhistorik (server/mediaimport.js): profil i Plex/Jellyfin (ext_key 'plex:<konto-id>') → profil här.
// user_id NULL = hoppa över. secret = hemanvändarens servertoken, bara medan löpande synk är på (lämnas aldrig ut).
// synced_at = senaste tiden i källan som förts in (synken tar bara det som ändrats efter den).
db.exec(`CREATE TABLE IF NOT EXISTS import_links(source TEXT NOT NULL, ext_key TEXT NOT NULL, ext_name TEXT,
  user_id INTEGER REFERENCES users(id) ON DELETE CASCADE, secret TEXT, synced_at INTEGER, updated INTEGER, PRIMARY KEY(source, ext_key));`);

// E-böcker och serietidningar (server/ebooks.js, bibliotekstypen 'ebook'). En rad per fil: format epub | cbz | pdf;
// series/series_no ur OPF (calibre:series, belongs-to-collection), ComicInfo.xml eller filnamnet; age = åldersgräns ur
// ComicInfo (AgeRating, år) – barnprofiler ser bara bibliotek med libraries.kids = 1 och där bara böcker utan högre
// gräns; rtl = läses höger till vänster (manga, page-progression-direction); pages = sidor (serietidningar, PDF);
// spine = EPUB:ens läsordning [{ href, chars, linear }] (chars = ungefärligt antal tecken, för procent), toc =
// innehållsförteckningen [{ title, href, frag, level }], manifest = { href: mediatyp } (vilka poster som får hämtas),
// page_names = serietidningens sidor (postnamn i arkivet). cover = 1 när e<id>-cover.jpg finns i /config/images.
// ebook_progress: läsposition per profil (locator = klientens position som JSON, percent 0–100). ebook_marks:
// bokmärken och markeringar per profil. ebook_fail: filer som inte gick att läsa (läses om när storlek/tid ändras).
// opds_passwords: lösenord för läsappar (OPDS, Basic-inloggning) – bara SHA-256 sparas, gäller bara /api/opds/*.
db.exec(`CREATE TABLE IF NOT EXISTS ebooks(id INTEGER PRIMARY KEY, library_id INTEGER NOT NULL REFERENCES libraries(id) ON DELETE CASCADE,
  path TEXT NOT NULL, format TEXT NOT NULL, title TEXT NOT NULL, sort_title TEXT, author TEXT, series TEXT, series_no REAL, volume INTEGER,
  year INTEGER, publisher TEXT, language TEXT, description TEXT, isbn TEXT, genres TEXT, age INTEGER, rtl INTEGER NOT NULL DEFAULT 0,
  manga INTEGER NOT NULL DEFAULT 0, pages INTEGER, spine TEXT, toc TEXT, manifest TEXT, page_names TEXT, chars INTEGER,
  cover INTEGER NOT NULL DEFAULT 0, size INTEGER, mtime INTEGER, added INTEGER NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS ebooks_path ON ebooks(library_id, path);
CREATE INDEX IF NOT EXISTS ebooks_series ON ebooks(library_id, series);
CREATE INDEX IF NOT EXISTS ebooks_added ON ebooks(library_id, added);
CREATE TABLE IF NOT EXISTS ebook_progress(user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  ebook_id INTEGER NOT NULL REFERENCES ebooks(id) ON DELETE CASCADE, locator TEXT, percent REAL NOT NULL DEFAULT 0,
  finished INTEGER NOT NULL DEFAULT 0, updated INTEGER NOT NULL, PRIMARY KEY(user_id, ebook_id));
CREATE INDEX IF NOT EXISTS ebook_progress_upd ON ebook_progress(user_id, updated);
CREATE TABLE IF NOT EXISTS ebook_marks(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  ebook_id INTEGER NOT NULL REFERENCES ebooks(id) ON DELETE CASCADE, kind TEXT NOT NULL CHECK(kind IN('bookmark','highlight')),
  locator TEXT NOT NULL, text TEXT, note TEXT, color TEXT, created INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS ebook_marks_book ON ebook_marks(user_id, ebook_id);
CREATE TABLE IF NOT EXISTS ebook_fail(path TEXT PRIMARY KEY, size INTEGER, mtime INTEGER, error TEXT);
CREATE TABLE IF NOT EXISTS opds_passwords(user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  key_hash TEXT NOT NULL UNIQUE, created INTEGER NOT NULL, created_ip TEXT, trusted INTEGER NOT NULL DEFAULT 0,
  last_used INTEGER, last_ip TEXT, client TEXT);`);
// Filen saknas sedan (Unix-sekunder) för musik, ljudböcker och e-böcker – som items.missing_since: skanningen hittade inte
// filen, raden står kvar dold med spellistor, favoriter, lyssningar, betyg, bokposition, bokmärken och läsposition och tar
// tillbaka allt när filen kommer tillbaka (samma sökväg eller flyttad). Tas bort efter missing_keep_days eller i
// Hälsokontrollen. albums.missing_since: albumet har bara saknade låtar (döljs, tas inte bort). NULL = finns.
addCol('tracks', 'missing_since', 'INTEGER');
addCol('albums', 'missing_since', 'INTEGER');
addCol('books', 'missing_since', 'INTEGER');
addCol('ebooks', 'missing_since', 'INTEGER');
db.exec(`CREATE INDEX IF NOT EXISTS tracks_missing ON tracks(library_id, missing_since) WHERE missing_since IS NOT NULL;
CREATE INDEX IF NOT EXISTS books_missing ON books(library_id, missing_since) WHERE missing_since IS NOT NULL;
CREATE INDEX IF NOT EXISTS ebooks_missing ON ebooks(library_id, missing_since) WHERE missing_since IS NOT NULL;`);
// Språkinlärningens ordlista (server/vocab.js) per profil: ordet, meningen (repliken), översättningen (den andra
// undertextens replik vid samma tid), undertextens språk, källan (titelns namn när ordet sparades), s/e = replikens
// tider i sekunder, position = var i filmen ordet klickades, audio = ljudspåret (strömindex) för ljudklippet.
// Titeln kan tas bort utan att orden försvinner (item_id blir NULL).
db.exec(`CREATE TABLE IF NOT EXISTS vocab(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  item_id INTEGER REFERENCES items(id) ON DELETE SET NULL, word TEXT NOT NULL, sentence TEXT NOT NULL DEFAULT '',
  translation TEXT NOT NULL DEFAULT '', lang TEXT, source TEXT NOT NULL DEFAULT '', s REAL, e REAL, position REAL, audio INTEGER,
  created INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS vocab_user ON vocab(user_id, created);
CREATE INDEX IF NOT EXISTS vocab_item ON vocab(item_id);`);
// Ögonblick (server/moments.js): klipp som hushållet delar. household = huvudkontots id. s/e = klippets tider i filmen
// (s = nyckelbilden vid stream copy), state 0 väntar/görs, 1 klar, 2 misslyckad. mute = tysta intervall (JSON, relativt
// klippet), muted = tystat i själva filen (skaparen hade påtvingat filter), ff_size = den tystade varianten <id>.ff.mp4,
// burn_prof = inbränd undertext med omaskerade svordomar. moment_shares = externa länkar (signerade, utgång, återkallas).
db.exec(`CREATE TABLE IF NOT EXISTS moments(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  household INTEGER NOT NULL, item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE, title TEXT NOT NULL, source TEXT NOT NULL DEFAULT '',
  s REAL NOT NULL, e REAL NOT NULL, audio INTEGER, sub TEXT, watermark INTEGER NOT NULL DEFAULT 0, state INTEGER NOT NULL DEFAULT 0,
  mode TEXT, error TEXT, size INTEGER NOT NULL DEFAULT 0, ff_size INTEGER NOT NULL DEFAULT 0, dur REAL, width INTEGER, height INTEGER,
  mute TEXT, muted INTEGER NOT NULL DEFAULT 0, burn_prof INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS moments_house ON moments(household, id);
CREATE INDEX IF NOT EXISTS moments_item ON moments(item_id);
CREATE INDEX IF NOT EXISTS moments_user ON moments(user_id);
CREATE TABLE IF NOT EXISTS moment_reactions(moment_id INTEGER NOT NULL REFERENCES moments(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, emoji TEXT NOT NULL, created INTEGER NOT NULL, PRIMARY KEY(moment_id, user_id, emoji));
CREATE TABLE IF NOT EXISTS moment_comments(id INTEGER PRIMARY KEY, moment_id INTEGER NOT NULL REFERENCES moments(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, text TEXT NOT NULL, created INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS moment_comments_m ON moment_comments(moment_id, id);
CREATE TABLE IF NOT EXISTS moment_shares(id INTEGER PRIMARY KEY, moment_id INTEGER NOT NULL REFERENCES moments(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires INTEGER NOT NULL, revoked INTEGER NOT NULL DEFAULT 0,
  views INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS moment_shares_m ON moment_shares(moment_id);`);
// "Det här har hänt" (server/recap.js): en sammanfattning per nyckel (urvalet + familjefiltret + språket), delas av
// profiler med samma sett-läge. eps = avsnitten som ingår (JSON, spoilergränsen kontrolleras mot dem), plan = urvalet
// med reserver (JSON), clips = klippen som blev (JSON), state 0 väntar/görs, 1 klar, 2 misslyckad, used = senast använd.
db.exec(`CREATE TABLE IF NOT EXISTS recaps(id INTEGER PRIMARY KEY, key TEXT NOT NULL UNIQUE, show_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  season INTEGER, scope TEXT, eps TEXT NOT NULL DEFAULT '[]', plan TEXT NOT NULL, ff INTEGER NOT NULL DEFAULT 0, state INTEGER NOT NULL DEFAULT 0,
  mode TEXT, clips TEXT, dur REAL, size INTEGER NOT NULL DEFAULT 0, error TEXT, created INTEGER NOT NULL, used INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS recaps_show ON recaps(show_id);
CREATE INDEX IF NOT EXISTS recaps_used ON recaps(used);`);

// ---- Index för stora bibliotek (uppmätt med 5 000 filmer, 60 000 avsnitt, 50 000 låtar; test/large-library-perf.test.js) ----
//   items_color_todo  bildfärgernas bakgrundsjobb (imgcolor.js): nästa omgång utan att gå igenom hela items (37 → 0,1 ms
//                     per omgång, tusentals omgångar efter en första skanning). Uttrycken måste vara exakt som i frågan.
//   items_kind_rating Liknande titlar (similarTo): de 2 000 med högst betyg utan att sortera alla (16 → 4 ms per titelsida)
//   tracks_album_dur  albumlistan: antal spår och speltid per album ur indexet (23 → 12 ms för 4 000 album). Bara
//                     låtar vars fil finns räknas (missing_since IS NULL, HERE_T i music.js): kolumnen ingår i indexet,
//                     annars läste räkningen raderna (ett delindex med villkoret används inte som täckande). Ett äldre
//                     index utan kolumnen byts ut.
//   items_search      sökningen (search.js ranked): förurvalet med instr() läser indexet i stället för hela raderna – se
//                     slutet av filen (kolumnen skapas av searchKeys)
db.exec(`CREATE INDEX IF NOT EXISTS items_color_todo ON items(kind='episode', id DESC)
  WHERE (poster=1 AND poster_color IS NULL) OR (backdrop=1 AND backdrop_color IS NULL) OR (thumb=1 AND thumb_color IS NULL);
CREATE INDEX IF NOT EXISTS items_kind_rating ON items(kind, rating);`);
if (!/missing_since/.test(db.prepare("SELECT sql FROM sqlite_master WHERE name='tracks_album_dur'").get()?.sql || '')) db.exec('DROP INDEX IF EXISTS tracks_album_dur');
db.exec('CREATE INDEX IF NOT EXISTS tracks_album_dur ON tracks(album_id, missing_since, duration)');

// Versionsmigreringar körs i tur och ordning så att även uppgradering från mycket gamla versioner får alla steg
const LATEST = SCHEMA_VERSION;
let ver = db.prepare('PRAGMA user_version').get().user_version;
if (ver < 2) {
  // v0.2: analysera om alla filer (HDR-info, bildundertexter)
  db.exec('UPDATE items SET mtime=0 WHERE path IS NOT NULL');
  ver = 2;
}
if (ver < 3) {
  // v0.3: token lagras hashade – gamla sessioner gäller inte längre (alla loggas ut en gång)
  db.exec('DELETE FROM sessions');
  ver = 3;
}
if (ver < 4) {
  // v0.4: hämta om metadata för genrer, åldersgräns och samlingar
  db.exec("UPDATE items SET meta_done=0 WHERE kind IN ('movie','show') AND tmdb_id IS NOT NULL");
  ver = 4;
}
if (ver < 5) {
  // v0.5: items.src_name (fylls i av skannern) och nya index – inget att göra här
  ver = 5;
}
if (ver < 6) {
  // Fotobibliotek: libraries.type tillåter 'photo' (allowLibraryType ovan)
  allowLibraryType('photo');
  ver = 6;
}
if (ver < 7) {
  // E-böcker och serietidningar: libraries.type tillåter 'ebook' (allowLibraryType ovan)
  allowLibraryType('ebook');
  ver = 7;
}
if (ver < 8) {
  // Prestanda med stora bibliotek: delindexet på id användes aldrig (ersatt av items_fv_todo ovan). De nya indexen
  // skapas med IF NOT EXISTS (se "Index för stora bibliotek" ovan; items_search i slutet av filen).
  db.exec('DROP INDEX IF EXISTS items_facets_todo');
  ver = 8;
}
if (ver !== db.prepare('PRAGMA user_version').get().user_version) db.exec(`PRAGMA user_version=${Math.max(ver, LATEST)}`);
// Äldre programversion mot en nyare databas startar bara med ALLOW_DOWNGRADE=1 (nedgraderingsskyddet ovan) – varna
if (ver > LATEST) console.warn(`[db] ALLOW_DOWNGRADE=1: databasen kommer från en nyare version av BraXhn TV (schema ${ver} > ${LATEST}). Nya kolumner och tabeller används inte. Uppdatera imagen – eller återställ backups/före-uppgradering-*.db om du vill gå tillbaka.`);
try { db.prepare("INSERT INTO settings(k,v) VALUES('app_version',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v").run(globalThis.__braxhnAppVersion); } catch {}

// IPTV (server/iptv/*): tillägg till live-TV:s tabeller tuners/channels/programs (skapas i livetv.js – därför egna
// tabeller här i stället för nya kolumner där). Skapas efter versionsmigreringarna: främmande nycklar mot tabeller som
// ännu inte finns (ny databas) är tillåtna i SQLite och kontrolleras först när rader skrivs.
//   iptv_sources  – källans typ (m3u/xtream), Xtream-inloggning (lämnas aldrig ut), rubriker, fler guider, schema
//   iptv_guides   – TV-guider (XMLTV) som gäller alla IPTV-källor, i prioritetsordning
//   channel_ext   – per kanal: rubriker (User-Agent/Referer), catch-up, tidsförskjutning, ursprungliga och ändrade värden
//                   (namn/nummer/grupp/logotyp skrivs tillbaka på channels efter varje uppdatering av listan), åldersgräns
//   iptv_groups   – kanalgrupper och VOD-kategorier: dölj, åldersgräns (barnprofiler), ordning
//   channel_favorites, iptv_reminders – per profil
//   iptv_vod, iptv_episodes, iptv_vod_progress – filmer och serier från Xtream-källor
db.exec(`CREATE TABLE IF NOT EXISTS iptv_sources(tuner_id INTEGER PRIMARY KEY REFERENCES tuners(id) ON DELETE CASCADE,
  type TEXT NOT NULL DEFAULT 'm3u', xt_user TEXT, xt_pass TEXT, headers TEXT, epg_urls TEXT, m3u_epg TEXT,
  refresh_hours INTEGER NOT NULL DEFAULT 24, allow_lan INTEGER NOT NULL DEFAULT 1, vod INTEGER NOT NULL DEFAULT 1, priority INTEGER NOT NULL DEFAULT 0,
  account TEXT, vod_refresh INTEGER, vod_error TEXT);
CREATE TABLE IF NOT EXISTS iptv_guides(id INTEGER PRIMARY KEY, name TEXT NOT NULL, url TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1,
  shift REAL NOT NULL DEFAULT 0, sort REAL, last_refresh INTEGER, error TEXT, channels INTEGER, programs INTEGER);
CREATE TABLE IF NOT EXISTS channel_ext(channel_id INTEGER PRIMARY KEY REFERENCES channels(id) ON DELETE CASCADE,
  headers TEXT, catchup TEXT, catchup_days INTEGER, catchup_source TEXT, shift REAL, xc_id INTEGER, radio INTEGER NOT NULL DEFAULT 0,
  adult INTEGER NOT NULL DEFAULT 0, alt_key TEXT, orig_name TEXT, orig_number TEXT, orig_group TEXT, orig_logo TEXT,
  name_o TEXT, number_o TEXT, group_o TEXT, logo_o TEXT, sort_o REAL, age INTEGER, ghidden INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS channel_ext_alt ON channel_ext(alt_key);
CREATE TABLE IF NOT EXISTS iptv_groups(kind TEXT NOT NULL DEFAULT 'live', name TEXT NOT NULL COLLATE NOCASE, hidden INTEGER NOT NULL DEFAULT 0,
  age INTEGER, auto INTEGER NOT NULL DEFAULT 0, sort REAL, PRIMARY KEY(kind, name));
CREATE TABLE IF NOT EXISTS channel_favorites(user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  channel_id INTEGER NOT NULL REFERENCES channels(id) ON DELETE CASCADE, added INTEGER NOT NULL, PRIMARY KEY(user_id, channel_id));
CREATE TABLE IF NOT EXISTS iptv_reminders(user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  channel_id INTEGER NOT NULL REFERENCES channels(id) ON DELETE CASCADE, start INTEGER NOT NULL, stop INTEGER, title TEXT NOT NULL,
  notified INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(user_id, channel_id, start));
CREATE INDEX IF NOT EXISTS iptv_reminders_due ON iptv_reminders(notified, start);
CREATE TABLE IF NOT EXISTS iptv_vod(id INTEGER PRIMARY KEY, tuner_id INTEGER NOT NULL REFERENCES tuners(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK(kind IN('movie','series')), ext_id TEXT NOT NULL, name TEXT NOT NULL, category TEXT, cover TEXT, backdrop TEXT,
  plot TEXT, year INTEGER, rating REAL, genre TEXT, cast_list TEXT, director TEXT, duration INTEGER, ext TEXT, added INTEGER, tmdb INTEGER,
  info INTEGER NOT NULL DEFAULT 0, seen INTEGER, UNIQUE(tuner_id, kind, ext_id));
CREATE INDEX IF NOT EXISTS iptv_vod_cat ON iptv_vod(kind, category);
CREATE TABLE IF NOT EXISTS iptv_episodes(id INTEGER PRIMARY KEY, vod_id INTEGER NOT NULL REFERENCES iptv_vod(id) ON DELETE CASCADE,
  ext_id TEXT NOT NULL, season INTEGER, episode INTEGER, title TEXT, plot TEXT, duration INTEGER, ext TEXT, image TEXT, UNIQUE(vod_id, ext_id));
CREATE TABLE IF NOT EXISTS iptv_vod_progress(user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK(kind IN('movie','episode')), ref_id INTEGER NOT NULL, position REAL NOT NULL DEFAULT 0, duration REAL,
  watched INTEGER NOT NULL DEFAULT 0, updated INTEGER NOT NULL, PRIMARY KEY(user_id, kind, ref_id));`);
// Färdiga källor (iptv/presets.js): hide_adult = vuxenkanaler tas inte med, list_epg = listans egen guide (url-tvg) används, preset = id:t
addCol('iptv_sources', 'hide_adult', 'INTEGER NOT NULL DEFAULT 0');
addCol('iptv_sources', 'list_epg', 'INTEGER NOT NULL DEFAULT 1');
addCol('iptv_sources', 'preset', 'TEXT');
// Mina kanaler (iptv/manual.js): enskilda kanaler som administratören lagt till med namn och strömadress. Källan är en
// vanlig rad i tuners (kind 'm3u') med iptv_sources.type 'manual'; kanallistan läses härifrån i stället för från en M3U-lista,
// så att Uppdatera aldrig tar bort dem. Ny tabell (CREATE IF NOT EXISTS) – befintliga databaser får den vid start.
db.exec(`CREATE TABLE IF NOT EXISTS iptv_manual(id INTEGER PRIMARY KEY, tuner_id INTEGER NOT NULL REFERENCES tuners(id) ON DELETE CASCADE,
  name TEXT NOT NULL, url TEXT NOT NULL, logo TEXT, group_name TEXT, number TEXT, epg_id TEXT, added INTEGER, UNIQUE(tuner_id, url));`);

// ---- söknycklar (searchkey.js) ----
// skey = normaliserad titel/namn med ord, skey2 = ev. andra sökbara fält (originaltitel, författare …), skeyc = båda i
// kompakt form ("spiderman lefabuleux…", för förurvalet i SQL utan replace() per rad). En utlösare i ren SQL
// nollställer skey när källfälten ändras och refreshKeys() räknar om de nollställda (vid start, efter skanning och
// före varje sökning). Så hålls nyckeln aktuell vid alla ställen som skriver titlar – även andra anslutningar
// (tester, sqlite3) och en äldre programversion kan skriva i tabellerna, eftersom utlösaren inte anropar JS.
const SEARCH_TABLES = new Map(); // tabell → { a: kolumner till skey, b: kolumner till skey2 }
const ident = (s) => { if (!/^[a-z_]+$/.test(s)) throw new Error('ogiltigt namn: ' + s); return s; };
/** Gör tabellen sökbar: kolumner via addCol, index, utlösare och nycklar för befintliga rader (i tx). Tabeller som
 *  skapas i andra moduler anropar den direkt efter sin CREATE TABLE. */
export function searchKeys(table, a, b = []) {
  ident(table); [...a, ...b].forEach(ident);
  addCol(table, 'skey', 'TEXT');
  if (b.length) addCol(table, 'skey2', 'TEXT');
  addCol(table, 'skeyc', 'TEXT');
  const src = [...a, ...b];
  db.exec(`CREATE INDEX IF NOT EXISTS ${table}_skey ON ${table}(skey);
    CREATE TRIGGER IF NOT EXISTS ${table}_skey_upd AFTER UPDATE OF ${src.join(', ')} ON ${table}
    WHEN ${src.map(c => `old.${c} IS NOT new.${c}`).join(' OR ')} BEGIN UPDATE ${table} SET skey=NULL WHERE rowid=new.rowid; END;`);
  SEARCH_TABLES.set(table, { a, b });
  const n = refreshKeys(table, Infinity);
  if (n > 1000) console.log(`[db] söknycklar: ${n} rader i ${table}`);
}
const joinKey = (r, cols) => searchKey(cols.map(c => r[c] ?? '').join(' '));
/** Räkna om nycklar som saknas (nya eller ändrade rader). max = högst så många rader per tabell i det här anropet. */
export function refreshKeys(only = null, max = 20000) {
  let n = 0;
  for (const [t, { a, b }] of SEARCH_TABLES) {
    if (only && t !== only) continue;
    for (let left = max; left > 0;) {
      // INDEXED BY: med statistik från när nycklarna saknades (t.ex. tagen direkt efter en första skanning) valde SQLite
      // annars att gå igenom hela tabellen – före varje sökning (50 000 låtar + 68 000 titlar: 37 → 0,1 ms)
      const rows = stmt(`SELECT rowid AS _id, ${[...a, ...b].join(', ')} FROM ${t} INDEXED BY ${t}_skey WHERE skey IS NULL LIMIT ?`).all(Math.min(5000, left));
      if (!rows.length) break;
      tx(() => {
        const st = b.length ? stmt(`UPDATE ${t} SET skey=?, skeyc=?, skey2=? WHERE rowid=?`) : stmt(`UPDATE ${t} SET skey=?, skeyc=? WHERE rowid=?`);
        for (const r of rows) {
          const k = joinKey(r, a), k2 = b.length ? joinKey(r, b) || null : null;
          const kc = compactKey(k) + (k2 ? ' ' + compactKey(k2) : '');
          b.length ? st.run(k, kc, k2, r._id) : st.run(k, kc, r._id);
        }
      });
      n += rows.length; left -= rows.length;
      if (rows.length < 5000) break;
    }
  }
  return n;
}

// Låt SQLite uppdatera statistik för frågeplaneraren (billigt; körs vid start och var 12:e timme)
const optimize = () => { try { db.exec('PRAGMA optimize'); } catch (e) { console.warn('[db] optimize:', e.message); } };
optimize();
setInterval(optimize, 12 * 3600e3).unref();
/** Kör ett tungt databasjobb (db-worker.js: 'vacuum' eller 'checkpoint') i en egen tråd med en egen anslutning, så
 *  att händelseslingan inte står still medan det pågår. Löses med jobbets svar, avvisas med SQLite-felet. */
export function inWorker(job, extra = {}) {
  return new Promise((resolve, reject) => {
    let done = false;
    const end = (fn, v) => { if (!done) { done = true; fn(v); } };
    const w = new Worker(new URL('./db-worker.js', import.meta.url), { workerData: { job, file: DBFILE, ...extra } });
    w.once('message', (m) => m.ok ? end(resolve, m) : end(reject, Object.assign(new Error(m.error), { code: m.code, errcode: m.errcode })));
    w.once('error', (e) => end(reject, e));
    w.once('exit', (c) => end(reject, new Error(`databasjobbet avbröts (${job}, kod ${c})`)));
  });
}
// WAL-filen: SQLite för över den till databasen själv (automatisk kontrollpunkt efter en skrivning, när filen passerat
// 1000 sidor) – i serverns anslutning, alltså med händelseslingan stilla. Normalt några MB och några ms. Men en lång
// läsning (en export, säkerhetskopian) hindrar kontrollpunkterna, och första skrivningen efteråt förde över allt på en
// gång: WAL 204 MB gav 458 ms stillastående, 413 MB nästan en sekund. Därför: växer filen över 8 MB stängs de
// automatiska kontrollpunkterna av och en egen tråd gör jobbet (db-worker.js); när allt är överfört slås de på igen.
// Ett fel i tråden slår också på dem igen (som förut). Är filen större än journal_size_limit (64 MB) kortas den i
// samma tråd (TRUNCATE) – annars gör serverns nästa skrivning det, och det tar också tid (206 → 64 MB: 65 ms här).
const AUTO_CHECKPOINT = 1000, WAL_KEEP = 64 << 20;
let walJob = null, autoOn = true;
const walSize = () => { try { return fs.statSync(DBFILE + '-wal').size; } catch { return 0; } };
const setAuto = (on) => { if (on !== autoOn) { try { db.exec(`PRAGMA wal_autocheckpoint=${on ? AUTO_CHECKPOINT : 0}`); autoOn = on; } catch {} } };
export function checkWal(start = 8 << 20) {
  if (walJob) return walJob;
  const size = walSize();
  if (size <= start && autoOn) return Promise.resolve(size);
  setAuto(false);
  return walJob = inWorker('checkpoint', { truncate: size > WAL_KEEP }).then((r) => {
    const done = !r.busy && r.log === r.checkpointed;
    if (done) setAuto(true); // annars läser någon fortfarande: försök igen nästa gång
    const after = walSize();
    if (size > WAL_KEEP) console.log(`[db] WAL-filen var ${Math.round(size / 2 ** 20)} MB – kontrollpunkt gjord${done ? '' : ' (delvis, databasen lästes samtidigt)'}, nu ${Math.round(after / 2 ** 20)} MB`);
    return after;
  }, (e) => { setAuto(true); noteDbError(e); console.warn('[db] kontrollpunkt för WAL misslyckades:', e.message); return walSize(); })
    .finally(() => { walJob = null; });
}
setInterval(() => checkWal(), 2000).unref();
export const CACHE = path.join(CONFIG, 'cache');
export const SUBS_DIR = path.join(CONFIG, 'subtitles');
for (const d of [CACHE, SUBS_DIR, path.join(CACHE, 'keyframes'), path.join(CACHE, 'fingerprints')]) fs.mkdirSync(d, { recursive: true });

// Förberedda satser återanvänds (att kompilera SQL kostar mer än att köra enkla frågor)
const stmts = new Map();
const STMT_MAX = 500;
export function stmt(sql) {
  let st = stmts.get(sql);
  if (st) { stmts.delete(sql); stmts.set(sql, st); return st; } // LRU: senast använd sist
  st = db.prepare(sql);
  stmts.set(sql, st);
  if (stmts.size > STMT_MAX) stmts.delete(stmts.keys().next().value);
  return st;
}
// ---- fel som beror på miljön, inte på koden: full disk, skrivskyddad /config, I/O-fel, låst eller skadad databas ----
// Läsning fortsätter att fungera när disken är full (WAL), så servern fortsätter: skrivningar misslyckas med ett
// begripligt fel (router.js: 507/503), det loggas en gång per tio minuter och syns i Administration (security-check).
// Första lyckade skrivningen efteråt nollställer läget.
const ENV_ERR = { 13: 'full', 8: 'readonly', 10: 'ioerr', 5: 'busy', 6: 'busy', 11: 'corrupt', 26: 'corrupt', 14: 'cantopen' };
/** 'full' | 'readonly' | 'ioerr' | 'busy' | 'corrupt' | 'cantopen' | null (vanligt fel, t.ex. en bugg eller UNIQUE) */
export function dbProblem(e) {
  if (!e || (e.code !== 'ERR_SQLITE_ERROR' && typeof e.errcode !== 'number')) return null;
  return ENV_ERR[(e.errcode ?? -1) & 0xff] || null;
}
export const DB_TEXT = {
  full: 'Disken där /config ligger är full – ändringar kan inte sparas förrän det finns ledigt utrymme igen',
  readonly: 'Databasen i /config är skrivskyddad – kontrollera att mappen är skrivbar för containerns användare (PUID/PGID)',
  ioerr: 'Läs- eller skrivfel på disken där /config ligger – kontrollera disken (SMART) och loggen i Unraid',
  busy: 'Databasen är låst av ett annat program – försök igen om en stund',
  corrupt: 'Databasen är skadad – återställ från en säkerhetskopia (se README, Felsökning)',
  cantopen: 'Databasfilen går inte att öppna – kontrollera /config'
};
export const dbHealth = { problem: null, since: 0, last: 0, count: 0, error: '' };
let dbWarned = 0;
export function noteDbError(e) {
  const p = dbProblem(e);
  if (!p) return null;
  const t = Date.now();
  if (dbHealth.problem !== p) Object.assign(dbHealth, { problem: p, since: t, count: 0 });
  dbHealth.last = t; dbHealth.count++; dbHealth.error = String(e.message || e).slice(0, 200);
  if (t - dbWarned > 10 * 60e3) { dbWarned = t; console.error(`[db] ${DB_TEXT[p]} (${dbHealth.error})`); }
  return p;
}
const dbOk = () => { if (dbHealth.problem && dbHealth.problem !== 'corrupt') { console.log('[db] skrivningar fungerar igen'); dbHealth.problem = null; dbWarned = 0; } };
export const get = (sql, ...p) => stmt(sql).get(...p);
export const all = (sql, ...p) => stmt(sql).all(...p);

// ---- låst databas: kort väntan, och skrivningar som kan vänta köas ----
// node:sqlite är synkront, så busy_timeout väntar med händelseslingan stilla: med 3 s stod hela servern (segment,
// hälsokontrollen) still 3 s för varje skrivning medan ett annat program höll skrivlåset. Läsningar påverkas inte (WAL).
// Medan servern svarar på förfrågningar väntar en vanlig skrivning högst DB_BUSY_MS (100 ms) och ger sedan 503 med
// DB_TEXT.busy. Skrivningar som kan vänta (framsteg, lyssningar, skärmtid, statistik, senast sedd) går genom later():
// är databasen låst köas de och görs i samma ordning när låset släpper. Nya försök görs med timer (50 ms, sedan
// längre upp till 0,5 s) och busy_timeout 0, så att ett försök aldrig väntar. En vanlig skrivning eller transaktion gör
// kön först, så att en senare ändring inte skrivs över av en äldre köad.
export const BUSY_MS = Math.max(0, Math.min(3000, parseInt(process.env.DB_BUSY_MS ?? '', 10) || 100));
const QUEUE_MAX = 20000;
let busyMs = 3000, serving = false;
const setBusy = (ms) => { if (ms !== busyMs) { db.exec(`PRAGMA busy_timeout=${ms}`); busyMs = ms; } };
/** Servern tar emot förfrågningar: kort väntan på en låst databas från och med nu (app.js) */
export function servingMode() { serving = true; setBusy(BUSY_MS); }
const queue = []; // { sql, p, done }
let retryTimer = null, retryMs = 0, queuedSince = 0, queuedTotal = 0, dropped = 0;
/** Antal köade skrivningar (väntar på att låset släpps) */
export const pendingWrites = () => queue.length;
const busyErr = (e) => dbProblem(e) === 'busy';
function exec1(w) {
  const r = stmt(w.sql).run(...w.p);
  if (w.done) { try { w.done(r); } catch (e) { console.warn('[db] efter köad skrivning:', e.message); } }
  return r;
}
/** Gör köade skrivningar i ordning. wait=false: utan väntan på låset. Ger felet om databasen fortfarande är låst. */
let draining = false;
function drain(wait) {
  if (!queue.length || db.isTransaction || draining) return null;
  const was = busyMs;
  if (!wait) setBusy(0);
  draining = true;
  try {
    while (queue.length) {
      const w = queue.shift();
      try { exec1(w); } // done kan själv köa en skrivning (later under draining): den hamnar sist och görs i samma varv
      catch (e) {
        if (busyErr(e)) { queue.unshift(w); noteDbError(e); return e; }
        // Full disk, skrivskyddad fil eller en bugg: skrivningen kan inte göras senare heller – hoppa över den
        noteDbError(e); console.warn('[db] en köad skrivning kunde inte sparas:', e.message);
      }
    }
  } finally { draining = false; if (!wait) setBusy(was); }
  console.log(`[db] databasen är inte låst längre – ${queuedTotal} väntande skrivningar sparades efter ${((Date.now() - queuedSince) / 1000).toFixed(1)} s${dropped ? ` (${dropped} äldsta hoppades över, kön var full)` : ''}`);
  queuedTotal = 0; dropped = 0;
  if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
  if (dbHealth.problem) dbOk();
  return null;
}
function retry() {
  retryTimer = null;
  if (!drain(false)) return;
  retryMs = Math.min(500, retryMs * 2);
  retryTimer = setTimeout(retry, retryMs); retryTimer.unref?.();
}
function enqueue(w) {
  if (draining) { queue.push(w); return; }
  if (!queue.length) {
    queuedSince = Date.now(); retryMs = 50;
    console.warn('[db] databasen är låst av ett annat program – framsteg och statistik sparas när låset släpps');
  }
  queue.push(w); queuedTotal++;
  if (queue.length > QUEUE_MAX) { queue.shift(); dropped++; }
  if (!retryTimer) { retryTimer = setTimeout(retry, retryMs); retryTimer.unref?.(); }
}
/**
 * Skrivning som kan vänta (framsteg, lyssningar, statistik): görs direkt om databasen inte är låst och ger då
 * resultatet. Är den låst (ett annat program skriver) köas den utan att vänta och null returneras; done(resultat)
 * anropas när den sparats. Full disk o.d. loggas (noteDbError) och ger null, som softRun. Vanliga fel kastas.
 */
export function later(sql, p = [], done = null) {
  const w = { sql, p, done };
  if (db.isTransaction || !serving) { // i en transaktion (har redan låset) eller under starten: som en vanlig skrivning
    let r;
    try { r = run(sql, ...p); } catch (e) { if (dbProblem(e)) return null; throw e; }
    if (done) { try { done(r); } catch (e) { console.warn('[db] efter köad skrivning:', e.message); } }
    return r;
  }
  if (draining || (queue.length && drain(false))) { enqueue(w); return null; }
  const was = busyMs;
  setBusy(0);
  try { const r = exec1(w); if (dbHealth.problem) dbOk(); return r; }
  catch (e) {
    if (busyErr(e)) { noteDbError(e); enqueue(w); return null; }
    if (dbProblem(e)) { noteDbError(e); return null; }
    throw e;
  } finally { setBusy(was); }
}
/** Försök spara köade skrivningar nu (avstängning): väntar högst ms på låset. Ger antalet som inte kunde sparas. */
export function flushWrites(ms = 2000) {
  if (!queue.length) return 0;
  const was = busyMs;
  setBusy(ms);
  try { drain(true); } finally { setBusy(was); }
  if (queue.length) console.warn(`[db] ${queue.length} väntande skrivningar kunde inte sparas – databasen är fortfarande låst`);
  return queue.length;
}
export function run(sql, ...p) {
  // Köade skrivningar först (ordningen), utan att vänta; är databasen låst blir det samma fel som skrivningen skulle få
  if (queue.length) { const e = drain(false); if (e) throw e; }
  let r;
  try { r = stmt(sql).run(...p); } catch (e) { noteDbError(e); throw e; }
  if (dbHealth.problem) dbOk();
  return r;
}
/** Skrivning som inte får stoppa det den hör till (senast sedd): misslyckas den när disken är full loggas det
 *  (noteDbError) och null returneras; är databasen låst köas den (later). Vanliga fel (buggar) kastas som förut. */
export const softRun = (sql, ...p) => later(sql, p);

/**
 * Kör fn i en transaktion (BEGIN IMMEDIATE/COMMIT, ROLLBACK vid fel). Kapslade anrop – eller anrop
 * medan någon annan transaktion pågår – använder SAVEPOINT. fn måste vara synkron.
 */
let txDepth = 0;
export function tx(fn) {
  if (txDepth > 0 || db.isTransaction) {
    const sp = `sp${++txDepth}`;
    db.exec(`SAVEPOINT ${sp}`);
    try { const r = fn(); db.exec(`RELEASE ${sp}`); return r; }
    catch (e) { try { db.exec(`ROLLBACK TO ${sp}; RELEASE ${sp}`); } catch {} throw e; }
    finally { txDepth--; }
  }
  if (queue.length) { const e = drain(false); if (e) throw e; } // köade skrivningar först (se later)
  try { db.exec('BEGIN IMMEDIATE'); } catch (e) { noteDbError(e); throw e; }
  txDepth++;
  try { const r = fn(); db.exec('COMMIT'); return r; }
  catch (e) { noteDbError(e); try { db.exec('ROLLBACK'); } catch {} throw e; }
  finally { txDepth--; }
}

// Filer som ffprobe inte kunde läsa (scanner.js): försöks igen först när storlek eller ändringstid ändras – annars
// försökte varje timskanning samma trasiga fil ("moov atom not found") och loggade den varje gång. tries = antal
// misslyckanden i rad med samma storlek/tid (tillfälliga fel, t.ex. en disk som vaknar, får några försök).
db.exec(`CREATE TABLE IF NOT EXISTS probe_fail(path TEXT PRIMARY KEY, library_id INTEGER REFERENCES libraries(id) ON DELETE CASCADE,
  size INTEGER, mtime INTEGER, error TEXT, tries INTEGER NOT NULL DEFAULT 1, at INTEGER NOT NULL)`);

const settingsCache = new Map();
export function getSetting(k, def = '') {
  if (settingsCache.has(k)) { const v = settingsCache.get(k); return v === null ? def : v; }
  const r = get('SELECT v FROM settings WHERE k=?', k);
  settingsCache.set(k, r ? r.v : null);
  return r ? r.v : def;
}
export function setSetting(k, v) {
  run('INSERT INTO settings(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v', k, String(v));
  settingsCache.delete(k); // läses om från databasen nästa gång (rätt även om en transaktion rullas tillbaka)
}
/** Ta bort en inställning (standardvärdet gäller igen) */
export function delSetting(k) {
  run('DELETE FROM settings WHERE k=?', k);
  settingsCache.delete(k);
}
export const now = () => Math.floor(Date.now() / 1000);
// Utfallet av en återställning vid start (se överst): en underkänd fil visas i Administration tills någon döljer den
// eller förbereder en ny återställning; en lyckad återställning tar bort ett gammalt besked
if (restoreRejected) setSetting('restore_failed', JSON.stringify(restoreRejected));
else if (restoreDone) setSetting('restore_failed', '');
/** Senaste återställning som underkändes vid start: { at (s), file } eller null */
export function restoreFailed() {
  try { const v = JSON.parse(getSetting('restore_failed', '') || 'null'); return v && Number.isFinite(v.at) ? { at: v.at, file: String(v.file || '') } : null; } catch { return null; }
}

// Söknycklar för tabellerna i db.js (övriga moduler anropar searchKeys efter sin CREATE TABLE)
searchKeys('items', ['title'], ['original_title']);
// Sökningens förurval (instr på skeyc) per typ: SQLite prövar villkoret på indexet och läser bara träffarnas rader.
// Delindex (skey IS NOT NULL, som sökfrågan alltid har): ett vanligt index på (kind, version_of) valdes annars av
// listItems för alla listor (kind=? AND version_of IS NULL) och startsidan tog 500 ms i stället för 40.
db.exec('CREATE INDEX IF NOT EXISTS items_search ON items(kind, version_of, skeyc) WHERE skey IS NOT NULL');
searchKeys('artists', ['name']);
searchKeys('albums', ['title']);
searchKeys('tracks', ['title']);
searchKeys('iptv_vod', ['name']);
searchKeys('ebooks', ['title'], ['author', 'series']);
