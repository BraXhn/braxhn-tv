// Demoservrar för App Store-skärmbilderna (.github/workflows/apple-screenshots.yml, apps/apple/APPSTORE.md).
// Hämtar korta klipp ur Blender Foundations öppna filmer och musik (Creative Commons, download.blender.org), skriver
// NFO-filer, affischer och bakgrunder, och startar två servrar i bakgrunden: en med svenska texter och en med engelska.
// Inga TMDB-anrop och inga nycklar. Kräver ffmpeg, ffprobe, curl och unzip.
//
//   node scripts/appstore-demo.mjs --work <mapp> [--serier]
//
// --serier lägger till ett seriebibliotek (en serie med två säsonger, avsnitten klipps ur samma filmer) för granskningen
// av säsongsväljaren och avsnittslistan (.github/workflows/ios-granskning.yml). App Store-bilderna tas utan.
//
// Skriver <mapp>/demo.env (SV_URL, EN_URL, DEMO_USER_<ENHET>, DEMO_PASSWORD) och <mapp>/pids (serverprocesserna).
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const WORK = path.resolve(arg('work', path.join(ROOT, '.appstore-demo')));
const BLENDER = 'https://download.blender.org';
const ADMIN = 'admin', ADMIN_PW = 'Huvudkonto-Bild-2026!';
// Ett konto per enhet: det som en enhet gör (musikkö, framsteg) syns inte i nästa enhets bilder
const USERS = { IPHONE: 'familjen', IPAD: 'familjen-ipad', TV: 'familjen-tv' }, USER_PW = 'Skarmbild-2026!';
const SERIES = process.argv.includes('--serier');
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const log = (...a) => console.log('[demo]', ...a);

/** Filmerna: källa (mp4/mov direkt, eller zip), längd på klippet, var bilderna tas och texterna på båda språken */
const FILMS = [
  { title: 'Tears of Steel', year: 2012, url: `${BLENDER}/demo/movies/ToS/tears_of_steel_720p.mov`, cut: 300, poster: 84, fanart: 211,
    srt: `${BLENDER}/demo/movies/ToS/subtitles/TOS-en.srt`, director: 'Ian Hubert',
    genres: { sv: ['Science fiction', 'Action'], en: ['Science Fiction', 'Action'] },
    tagline: { sv: 'Ett brustet hjärta kan rädda världen.', en: 'A broken heart can save the world.' },
    plot: { sv: 'I ett framtida Amsterdam försöker en grupp forskare och soldater rädda världen från förstörande robotar – genom att laga ett gammalt brustet hjärta.',
      en: 'In a future Amsterdam, a group of scientists and soldiers try to save the world from destructive robots – by mending an old broken heart.' } },
  { title: 'Sintel', year: 2010, url: `${BLENDER}/durian/trailer/sintel_trailer-720p.mp4`, poster: 20, fanart: 33, director: 'Colin Levy',
    genres: { sv: ['Animerat', 'Fantasy', 'Äventyr'], en: ['Animation', 'Fantasy', 'Adventure'] },
    tagline: { sv: 'Hon letar efter sin drake.', en: 'She is looking for her dragon.' },
    plot: { sv: 'Den ensamma Sintel letar efter babydraken hon räddade och tog hand om. Sökandet tar henne genom snö, öken och farliga marker.',
      en: 'Lonely Sintel searches for the baby dragon she rescued and raised. Her quest takes her through snow, desert and dangerous lands.' } },
  { title: 'Big Buck Bunny', year: 2008, url: `${BLENDER}/peach/trailer/trailer_720p.mov`, poster: 11, fanart: 4.5, director: 'Sacha Goedegebure',
    genres: { sv: ['Animerat', 'Komedi', 'Familj'], en: ['Animation', 'Comedy', 'Family'] },
    tagline: { sv: 'Det var en gång en snäll kanin …', en: 'Once upon a time there was a gentle rabbit …' },
    plot: { sv: 'En stor och snäll kanin njuter av en solig dag i skogen – tills tre busiga gnagare går för långt. Då är det dags för en hämnd med finess.',
      en: 'A big, gentle rabbit enjoys a sunny day in the forest – until three mischievous rodents go too far. Time for some very elaborate payback.' } },
  { title: 'Elephants Dream', year: 2006, url: `${BLENDER}/ED/elephantsdream-720-h264-st-aac.mov`, cut: 300, poster: 140, fanart: 70, director: 'Bassam Kurdali',
    genres: { sv: ['Animerat', 'Science fiction'], en: ['Animation', 'Science Fiction'] },
    tagline: { sv: 'Allt är inte som det ser ut.', en: 'Nothing is what it seems.' },
    plot: { sv: 'Emo och Proog utforskar en oändlig, mekanisk värld. Gamle Proog vill visa allt han skapat – men Emo börjar undra vad som är verkligt.',
      en: 'Emo and Proog explore an endless mechanical world. Old Proog wants to show everything he has built – but Emo starts to wonder what is real.' } },
  { title: 'Caminandes: Gran Dillama', year: 2013, zip: `${BLENDER}/demo/movies/caminandes_gran_dillama.mp4.zip`, poster: 40, fanart: 90, director: 'Pablo Vazquez',
    genres: { sv: ['Animerat', 'Komedi', 'Familj'], en: ['Animation', 'Comedy', 'Family'] },
    tagline: { sv: 'Gräset är alltid grönare på andra sidan.', en: 'The grass is always greener on the other side.' },
    plot: { sv: 'Lamadjuret Koro i Patagonien vill bara åt det gröna gräset på andra sidan stängslet. Men stängslet är elektriskt.',
      en: 'Koro the llama in Patagonia just wants the green grass on the other side of the fence. But the fence is electric.' } }
];
/** Musiken: Elephants Dream-musiken (Jan Morgenstern, CC BY) och Tears of Steel-musiken (Joram Letwory, CC BY-ND) */
const ALBUMS = [
  { artist: 'Jan Morgenstern', album: 'Elephants Dream', year: 2006, cover: `${BLENDER}/ED/cover.jpg`,
    tracks: ['1-TheWires', '2-TypewriterDance', '3-TheSafestPlace', '4-EmoCreates', '5-EndTitle', '6-TeaserMusic', '7-Ambience']
      .map(f => ({ url: `${BLENDER}/ED/${f}.mp3`, title: f.replace(/^\d-/, '').replace(/([a-z])([A-Z])/g, '$1 $2') })) },
  { artist: 'Joram Letwory', album: 'Tears of Steel', year: 2012, coverFrom: 'Tears of Steel',
    tracks: ['01 40 years later', '02 The dome', '03 The battle', '04 End credits']
      .map(f => ({ url: `${BLENDER}/demo/movies/ToS/Tears-Of-Steel-OST/${encodeURIComponent(f)}.mp3`, title: f.slice(3).replace(/^./, c => c.toUpperCase()) })) }
];

/** Serien: avsnitten är delar av filmklippen ovan (inga fler nedladdningar). from = filmens titel, at/len i sekunder */
const SHOW = {
  title: { sv: 'Öppna filmer', en: 'Open Movies' }, year: 2006, folder: 'Open Movies (2006)', poster: { from: 'Sintel', at: 20 },
  fanart: { from: 'Tears of Steel', at: 211 },
  genres: { sv: ['Animerat', 'Dokumentär'], en: ['Animation', 'Documentary'] },
  plot: { sv: 'Blender Foundations öppna kortfilmer, del för del: drömmar, drakar, kaniner och robotar – fria att se och dela.',
    en: 'The Blender Foundation open short films, part by part: dreams, dragons, rabbits and robots – free to watch and share.' },
  seasons: [
    [{ from: 'Elephants Dream', at: 0, len: 100, title: { sv: 'Maskinen', en: 'The Machine' },
      plot: { sv: 'Proog visar Emo vägen genom den mekaniska världen.', en: 'Proog shows Emo the way through the mechanical world.' } },
     { from: 'Big Buck Bunny', at: 0, len: 40, title: { sv: 'En solig morgon', en: 'A Sunny Morning' },
      plot: { sv: 'Kaninen vaknar och möter tre busiga gnagare.', en: 'The rabbit wakes up and meets three mischievous rodents.' } },
     { from: 'Elephants Dream', at: 100, len: 100, title: { sv: 'Emo tvivlar', en: 'Emo Has Doubts' },
      plot: { sv: 'Emo börjar undra om maskinerna verkligen finns.', en: 'Emo starts to wonder whether the machines are real.' } }],
    [{ from: 'Sintel', at: 0, len: 50, title: { sv: 'Draken', en: 'The Dragon' },
      plot: { sv: 'Sintel ger sig ut för att hitta sin drake.', en: 'Sintel sets out to find her dragon.' } },
     { from: 'Tears of Steel', at: 0, len: 100, title: { sv: 'Amsterdam', en: 'Amsterdam' },
      plot: { sv: 'Forskarna samlas i ett framtida Amsterdam.', en: 'The scientists gather in a future Amsterdam.' } },
     { from: 'Tears of Steel', at: 100, len: 100, title: { sv: 'Det brustna hjärtat', en: 'The Broken Heart' },
      plot: { sv: 'Ett gammalt gräl kan rädda världen.', en: 'An old quarrel might save the world.' } },
     { from: 'Caminandes: Gran Dillama', at: 0, len: 60, title: { sv: 'Stängslet', en: 'The Fence' },
      plot: { sv: 'Koro vill bara komma åt gräset på andra sidan.', en: 'Koro just wants the grass on the other side.' } }]
  ]
};

const run = (cmd, args) => execFileSync(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 << 20 }).toString();
const ff = (args) => run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args]);
const probe = (f) => JSON.parse(run('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', f]));
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
/** Hämtar en fil en gång (cache i WORK/cache) */
function download(url, file) {
  if (fs.existsSync(file) && fs.statSync(file).size > 0) return file;
  log('hämtar', url);
  run('curl', ['-fsSL', '--retry', '4', '--retry-delay', '3', '-o', file + '.part', url]);
  fs.renameSync(file + '.part', file);
  return file;
}
/** Ett typsnitt för titeln på affischen (macOS), annars utan text */
const FONT = ['/System/Library/Fonts/Supplemental/Arial Bold.ttf', '/System/Library/Fonts/Helvetica.ttc', '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'].find(f => fs.existsSync(f));

/** Videoklippet som mp4 (h264 + aac), bilderna och undertexten i cache/<titel>/ */
function prepareFilm(f, cache) {
  const dir = path.join(cache, f.title.replace(/[^\w]+/g, '_'));
  fs.mkdirSync(dir, { recursive: true });
  const out = path.join(dir, 'film.mp4');
  if (!fs.existsSync(out)) {
    let src = f.url;
    if (f.zip) {
      const z = download(f.zip, path.join(dir, 'src.zip'));
      const x = path.join(dir, 'zip'); fs.mkdirSync(x, { recursive: true });
      run('unzip', ['-o', '-q', z, '-d', x]);
      const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
      src = walk(x).find(p => /\.(mp4|mov|m4v|mkv)$/i.test(p) && !/__MACOSX/.test(p));
      if (!src) throw new Error('ingen film i ' + f.zip);
    }
    const cut = f.cut ? ['-t', String(f.cut)] : [];
    log('klipper', f.title);
    // Först utan omkodning (snabbt); är det inte h264 + aac kodas klippet om till 720p
    ff(['-i', src, ...cut, '-map', '0:v:0', '-map', '0:a:0?', '-c', 'copy', '-movflags', '+faststart', out + '.tmp.mp4']);
    const st = probe(out + '.tmp.mp4').streams;
    const v = st.find(s => s.codec_type === 'video'), a = st.find(s => s.codec_type === 'audio');
    if (v?.codec_name === 'h264' && (!a || a.codec_name === 'aac') && (v.height || 0) <= 1080) fs.renameSync(out + '.tmp.mp4', out);
    else {
      log('kodar om', f.title, v?.codec_name, a?.codec_name);
      ff(['-i', out + '.tmp.mp4', '-map', '0:v:0', '-map', '0:a:0?', '-vf', 'scale=-2:720', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '22',
        '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '160k', '-ac', '2', '-movflags', '+faststart', out]);
      fs.rmSync(out + '.tmp.mp4');
    }
    if (f.zip) fs.rmSync(path.join(dir, 'zip'), { recursive: true, force: true });
  }
  const dur = +probe(out).format.duration || 60;
  const at = (s) => String(Math.min(s, Math.max(0, dur - 2)));
  // Svarta kanter (brevlåda) skärs bort från bilderna; bakgrunden blir 16:9 som TMDB:s
  const bars = (t) => {
    const r = spawnSync('ffmpeg', ['-hide_banner', '-ss', at(t), '-i', out, '-t', '1', '-vf', 'cropdetect=limit=24:round=2', '-f', 'null', '-'], { encoding: 'utf8' });
    const m = [...String(r.stderr || '').matchAll(/crop=(\d+:\d+:\d+:\d+)/g)].pop();
    return m ? `crop=${m[1]},` : '';
  };
  const fanart = path.join(dir, 'fanart.jpg'), poster = path.join(dir, 'poster.jpg');
  if (!fs.existsSync(fanart)) ff(['-ss', at(f.fanart), '-i', out, '-frames:v', '1', '-vf', bars(f.fanart) + "crop='min(iw,ih*16/9)':'min(ih,iw*9/16)',scale=1920:1080", '-q:v', '2', fanart]);
  if (!fs.existsSync(poster)) {
    // Affischen: en bildruta beskuren till 2:3 med titeln nederst
    const base = bars(f.poster) + `scale=-2:1500,crop=1000:1500`;
    const title = f.title.replace(/:/g, '\\:').replace(/'/g, '');
    const text = FONT ? `,drawbox=y=ih-360:w=iw:h=360:color=black@0.55:t=fill,drawtext=fontfile='${FONT}':text='${title}':fontcolor=white:fontsize=${f.title.length > 16 ? 62 : 92}:x=(w-tw)/2:y=h-250,drawtext=fontfile='${FONT}':text='${f.year}  ·  Blender Foundation':fontcolor=white@0.8:fontsize=40:x=(w-tw)/2:y=h-120` : '';
    try { ff(['-ss', at(f.poster), '-i', out, '-frames:v', '1', '-vf', base + text, '-q:v', '2', poster]); }
    catch (e) { log('affisch utan text:', String(e.stderr || e.message).split('\n')[0]); ff(['-ss', at(f.poster), '-i', out, '-frames:v', '1', '-vf', base, '-q:v', '2', poster]); }
  }
  let srt = null;
  if (f.srt) { try { srt = download(f.srt, path.join(dir, 'en.srt')); } catch { log('ingen undertext för', f.title); } }
  return { out, fanart, poster, srt };
}

function nfo(f, lang) {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<movie>
  <title>${esc(f.title)}</title>
  <year>${f.year}</year>
  <premiered>${f.year}-01-01</premiered>
  <tagline>${esc(f.tagline[lang])}</tagline>
  <plot>${esc(f.plot[lang])}</plot>
${f.genres[lang].map(g => `  <genre>${esc(g)}</genre>`).join('\n')}
  <studio>Blender Foundation</studio>
  <director>${esc(f.director)}</director>
  <mpaa>${lang === 'sv' ? 'Btl' : 'G'}</mpaa>
</movie>
`;
}

/** Seriens avsnitt (klippta utan omkodning) och bilder i cache/serie/; avsnitt vars film saknas hoppas över */
function prepareShow(cache, films) {
  const dir = path.join(cache, 'serie');
  fs.mkdirSync(dir, { recursive: true });
  const film = (t) => films.find(x => x.f.title === t)?.p;
  const frame = (t, at, out, vf) => { const p = film(t); if (p && !fs.existsSync(out)) ff(['-ss', String(at), '-i', p.out, '-frames:v', '1', '-vf', vf, '-q:v', '2', out]); return fs.existsSync(out) ? out : null; };
  const seasons = SHOW.seasons.map((eps, si) => eps.map((e, ei) => {
    const p = film(e.from);
    if (!p) return null;
    const out = path.join(dir, `s${si + 1}e${ei + 1}.mp4`);
    if (!fs.existsSync(out)) ff(['-ss', String(e.at), '-i', p.out, '-t', String(e.len), '-map', '0:v:0', '-map', '0:a:0?', '-c', 'copy', '-movflags', '+faststart', out]);
    const thumb = frame(e.from, e.at + Math.min(12, e.len / 3), path.join(dir, `s${si + 1}e${ei + 1}-thumb.jpg`), 'scale=960:-2');
    return { ...e, season: si + 1, episode: ei + 1, out, thumb };
  }).filter(Boolean));
  if (!seasons.some(s => s.length)) return null;
  const poster = frame(SHOW.poster.from, SHOW.poster.at, path.join(dir, 'poster.jpg'), 'scale=-2:1500,crop=1000:1500');
  const fanart = frame(SHOW.fanart.from, SHOW.fanart.at, path.join(dir, 'fanart.jpg'), "crop='min(iw,ih*16/9)':'min(ih,iw*9/16)',scale=1920:1080");
  return { seasons, poster, fanart };
}

const showNfo = (lang) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<tvshow>
  <title>${esc(SHOW.title[lang])}</title>
  <year>${SHOW.year}</year>
  <premiered>${SHOW.year}-03-24</premiered>
  <plot>${esc(SHOW.plot[lang])}</plot>
${SHOW.genres[lang].map(g => `  <genre>${esc(g)}</genre>`).join('\n')}
  <studio>Blender Foundation</studio>
  <mpaa>${lang === 'sv' ? 'Btl' : 'TV-G'}</mpaa>
</tvshow>
`;
const episodeNfo = (e, lang) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<episodedetails>
  <title>${esc(e.title[lang])}</title>
  <season>${e.season}</season>
  <episode>${e.episode}</episode>
  <plot>${esc(e.plot[lang])}</plot>
  <aired>${SHOW.year + e.season - 1}-0${e.season}-${String(e.episode * 7).padStart(2, '0')}</aired>
</episodedetails>
`;

/** Mediamappen för ett språk: filerna länkas från cachen (inga kopior) */
function buildMedia(lang, films, music, show) {
  const media = path.join(WORK, lang, 'media');
  fs.rmSync(media, { recursive: true, force: true });
  const link = (from, to) => { fs.mkdirSync(path.dirname(to), { recursive: true }); try { fs.linkSync(from, to); } catch { fs.copyFileSync(from, to); } };
  for (const { f, p } of films) {
    const name = `${f.title.replace(/:/g, ' -')} (${f.year})`;
    const d = path.join(media, 'Filmer', name);
    link(p.out, path.join(d, `${name}.mp4`));
    link(p.poster, path.join(d, 'poster.jpg'));
    link(p.fanart, path.join(d, 'fanart.jpg'));
    if (p.srt) link(p.srt, path.join(d, `${name}.en.srt`));
    fs.writeFileSync(path.join(d, 'movie.nfo'), nfo(f, lang));
  }
  if (show) {
    const d = path.join(media, 'Serier', SHOW.folder);
    if (show.poster) link(show.poster, path.join(d, 'poster.jpg'));
    if (show.fanart) link(show.fanart, path.join(d, 'fanart.jpg'));
    fs.writeFileSync(path.join(d, 'tvshow.nfo'), showNfo(lang));
    for (const eps of show.seasons) for (const e of eps) {
      const s2 = String(e.season).padStart(2, '0'), base = `Open Movies - S${s2}E${String(e.episode).padStart(2, '0')}`;
      const sd = path.join(d, `Season ${s2}`);
      link(e.out, path.join(sd, base + '.mp4'));
      if (e.thumb) link(e.thumb, path.join(sd, base + '-thumb.jpg'));
      fs.writeFileSync(path.join(sd, base + '.nfo'), episodeNfo(e, lang));
    }
  }
  for (const a of music) for (const t of a.files) link(t, path.join(media, 'Musik', a.artist, a.album, path.basename(t)));
  for (const a of music) if (a.coverFile) link(a.coverFile, path.join(media, 'Musik', a.artist, a.album, 'cover.jpg'));
  // En ljudbok för granskningsbilderna av Lyssna och bokens spelare (UITests/iOS/VisaMusikIOS.swift): Elephants
  // Dream-musiken som en bok med ett kapitel per fil
  const ed = music.find(a => a.album === 'Elephants Dream');
  if (ed) {
    const d = path.join(media, 'Ljudbocker', 'Jan Morgenstern', lang === 'sv' ? 'Elefanternas dröm' : 'Dream of the Elephants');
    for (const t of ed.files) link(t, path.join(d, path.basename(t)));
    if (ed.coverFile) link(ed.coverFile, path.join(d, 'cover.jpg'));
  }
  return media;
}

function prepareMusic(cache, films) {
  const out = [];
  for (const a of ALBUMS) {
    try {
      const dir = path.join(cache, 'musik', a.album.replace(/[^\w]+/g, '_'));
      fs.mkdirSync(dir, { recursive: true });
      const files = a.tracks.map((t, i) => {
        const src = download(t.url, path.join(dir, `src${i + 1}.mp3`));
        const dst = path.join(dir, `${String(i + 1).padStart(2, '0')} ${t.title}.mp3`);
        if (!fs.existsSync(dst)) ff(['-i', src, '-map', '0:a', '-c', 'copy', '-map_metadata', '-1', '-id3v2_version', '3',
          '-metadata', `title=${t.title}`, '-metadata', `artist=${a.artist}`, '-metadata', `album_artist=${a.artist}`, '-metadata', `album=${a.album}`,
          '-metadata', `date=${a.year}`, '-metadata', `track=${i + 1}/${a.tracks.length}`, '-metadata', 'genre=Soundtrack', dst]);
        return dst;
      });
      let coverFile = null;
      if (a.cover) { try { coverFile = download(a.cover, path.join(dir, 'cover.jpg')); } catch { /* utan omslag */ } }
      if (!coverFile && a.coverFrom) {
        const p = films.find(x => x.f.title === a.coverFrom)?.p;
        if (p) { coverFile = path.join(dir, 'cover.jpg'); if (!fs.existsSync(coverFile)) ff(['-i', p.fanart, '-vf', 'crop=ih:ih,scale=1000:1000', '-q:v', '2', coverFile]); }
      }
      out.push({ ...a, files, coverFile });
    } catch (e) { log('hoppar över albumet', a.album + ':', String(e.stderr || e.message).split('\n')[0]); }
  }
  return out;
}

/** En server i bakgrunden (fortsätter efter att skriptet slutat), konfigurerad med bibliotek och konto */
async function startServer(lang, port, media) {
  const root = path.join(WORK, lang);
  for (const d of ['config', 'tc']) fs.rmSync(path.join(root, d), { recursive: true, force: true });
  const logFd = fs.openSync(path.join(root, 'server.log'), 'a');
  const proc = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'server/index.js'], {
    cwd: ROOT, detached: true, stdio: ['ignore', logFd, logFd],
    env: { ...process.env, PORT: String(port), HTTPS_PORT: String(port + 100), CONFIG_DIR: path.join(root, 'config'), MEDIA_ROOT: media,
      TRANSCODE_DIR: path.join(root, 'tc'), TMDB_API_KEY: '', WATCH_FILES: '0', BOOK_METADATA: '0', MUSIC_METADATA: '0', MUSIC_LYRICS_ONLINE: '0',
      MUSIC_LOUDNESS: '0', UPDATE_CHECK: '0', HWACCEL: 'none', DLNA: '0' }
  });
  proc.unref();
  fs.appendFileSync(path.join(WORK, 'pids'), proc.pid + '\n');
  const base = `http://127.0.0.1:${port}`;
  let cookie = '';
  const req = async (p, method = 'GET', body) => {
    const r = await fetch(base + p, { method, headers: { ...(cookie ? { cookie } : {}), ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const sc = r.headers.get('set-cookie'); if (sc && /kt=/.test(sc) && !/Max-Age=0/.test(sc)) cookie = sc.split(';')[0];
    const data = (r.headers.get('content-type') || '').includes('json') ? await r.json() : null;
    if (!r.ok) throw new Error(`${method} ${p}: ${r.status} ${JSON.stringify(data)}`);
    return data;
  };
  let up = false;
  for (let i = 0; i < 150 && !up; i++) { try { up = (await fetch(base + '/api/health')).ok || true; } catch { await sleep(200); } }
  if (!up) throw new Error(`servern (${lang}) startade inte – se ${path.join(root, 'server.log')}`);
  await req('/api/setup', 'POST', { name: ADMIN, password: ADMIN_PW });
  await req('/api/settings', 'PUT', { language: lang === 'sv' ? 'sv-SE' : 'en-US' }).catch(e => log('språket:', e.message));
  await req('/api/libraries', 'POST', { name: lang === 'sv' ? 'Filmer' : 'Movies', type: 'movie', path: path.join(media, 'Filmer') });
  if (fs.existsSync(path.join(media, 'Serier'))) await req('/api/libraries', 'POST', { name: lang === 'sv' ? 'Serier' : 'TV Shows', type: 'show', path: path.join(media, 'Serier') });
  if (fs.existsSync(path.join(media, 'Musik'))) await req('/api/libraries', 'POST', { name: lang === 'sv' ? 'Musik' : 'Music', type: 'music', path: path.join(media, 'Musik') });
  if (fs.existsSync(path.join(media, 'Ljudbocker'))) await req('/api/libraries', 'POST', { name: lang === 'sv' ? 'Ljudböcker' : 'Audiobooks', type: 'audiobook', path: path.join(media, 'Ljudbocker') });
  for (let i = 0; i < 900; i++) {
    await sleep(1000);
    const s = await req('/api/scan');
    if (i > 3 && !s.running && !s.analysis?.running && s.last) break;
  }
  const adminCookie = cookie;
  let count = 0;
  for (const user of Object.values(USERS)) {
    cookie = adminCookie;
    await req('/api/users', 'POST', { name: user, password: USER_PW });
    // Kontot: Fortsätt titta på en film (startsidans hylla)
    cookie = '';
    await req('/api/login', 'POST', { name: user, password: USER_PW });
    const libs = await req('/api/libraries');
    const movies = libs.find(l => l.type === 'movie');
    const items = (await req(`/api/libraries/${movies.id}/items`)).items || [];
    if (!count) log(lang, 'filmer:', items.map(i => i.title).join(', '));
    count = items.length;
    const ed = items.find(i => i.title === 'Elephants Dream');
    if (ed) await req(`/api/items/${ed.id}/progress`, 'POST', { position: 95, duration: ed.duration || 300 }).catch(e => log('framsteg:', e.message));
  }
  return { base, count };
}

async function main() {
  fs.mkdirSync(path.join(WORK, 'cache'), { recursive: true });
  fs.rmSync(path.join(WORK, 'pids'), { force: true });
  const cache = path.join(WORK, 'cache');
  const films = [];
  for (const f of FILMS) {
    try { films.push({ f, p: prepareFilm(f, cache) }); }
    catch (e) { log('hoppar över', f.title + ':', String(e.stderr || e.message).split('\n').slice(0, 3).join(' ')); }
  }
  if (films.length < 3) throw new Error(`bara ${films.length} filmer gick att hämta från ${BLENDER}`);
  const music = prepareMusic(cache, films);
  let show = null;
  if (SERIES) { try { show = prepareShow(cache, films); } catch (e) { log('ingen serie:', String(e.stderr || e.message).split('\n')[0]); } }
  const servers = {};
  for (const [lang, port] of [['sv', 8420], ['en', 8421]]) {
    const media = buildMedia(lang, films, music, show);
    servers[lang] = await startServer(lang, port, media);
  }
  fs.writeFileSync(path.join(WORK, 'demo.env'),
    `SV_URL=${servers.sv.base}\nEN_URL=${servers.en.base}\n${Object.entries(USERS).map(([k, u]) => `DEMO_USER_${k}=${u}\n`).join('')}DEMO_PASSWORD=${USER_PW}\n`);
  log('klart:', JSON.stringify(servers));
}
main().catch(e => { console.error('[demo] FEL:', e.message); process.exit(1); });
