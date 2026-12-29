// macOS-jobbet i testsamlingen: servern skapar HLS för de viktigaste källorna och Apples egna verktyg
// kontrollerar resultatet – mediastreamvalidator (om det finns), AVFoundation (AVPlayerCheck.swift, samma
// HLS-spelare och avkodare som iPhone/Apple TV) och WebKit via Playwright (webbspelaren med Safaris egen HLS).
//
//   node test/media/apple-check.mjs --out <mapp> [--avplayer <avcheck-binär>] [--webkit <mapp med playwright>] [--bara start]
//
// Startposition (Fortsätt titta, START nedan): AVPlayerCheck frågar /playback med start= som appen och Safari och
// spelar därifrån, via en mellanhand (startlog.mjs) som loggar varje segment spelaren hämtar. Kravet: bilden kommer
// inom 2 s från positionen och det första segmentet är det där positionen ligger, inte segment 0. --bara start kör
// bara de fallen (workflowets läge "startposition").
//
// Avslutas med kod 1 om ett obligatoriskt fall misslyckas. Allt sparas i <mapp> (spellistor, resultat, serverlogg).
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { generate, linkLibrary, SOURCES } from './sources.mjs';
import { startServer, PW } from './server.mjs';
import { parseMaster, codecsOf } from './hlscheck.mjs';
import { segmentProxy, judgeStart, pidOf } from './startlog.mjs';

const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
const OUT = path.resolve(arg('--out') || 'apple-check');
const ONLY_START = arg('--bara') === 'start';
fs.mkdirSync(OUT, { recursive: true });
const sh = (cmd, args, opts = {}) => new Promise((ok) => {
  const p = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], ...opts });
  let out = '';
  p.stdout.on('data', c => { out += c; process.stdout.write(c); });
  p.stderr.on('data', c => { out += c; process.stderr.write(c); });
  const timer = opts.timeout ? setTimeout(() => p.kill('SIGKILL'), opts.timeout) : null;
  p.on('close', (code) => { if (timer) clearTimeout(timer); ok({ code, out }); });
  p.on('error', (e) => ok({ code: -1, out: e.message }));
});

const SAFARI = 'c=mp4&v=h264,hevc&a=aac,mp3,ac3,eac3&nhls=1';
// Som AppModel.capabilities: avp=1 på både iPhone och Apple TV, nhls=1 bara på iPhone/iPad. fmp4=1 (appen 1.7.7):
// H.264-remux i fMP4 med Dolby orört på iPhone/iPad och öppen GOP utan omkodning. *_OLD = appen före 1.7.7 (TS som förut).
const IOS_OLD = 'c=mp4&v=h264,hevc&a=aac,ac3,eac3,mp3,flac,alac&hdr=1&dv=0&avp=1&nhls=1';
const TV_OLD = 'c=mp4&v=h264,hevc&a=aac,ac3,eac3,mp3,flac,alac&hdr=1&dv=0&avp=1';
const IOS_APP = IOS_OLD + '&fmp4=1';
const TV_APP = TV_OLD + '&fmp4=1';
// Spelare som inte är AVPlayer (ingen avp/nhls): ingen I-frame-spellista – kontrollfallet för snabbspolningen
const NOT_APPLE = 'c=mp4&v=h264,hevc&a=aac,ac3,eac3';
// required: false = underlag (resultatet visas men stoppar inte jobbet)
// want: läget servern ska välja, hdr: källans HDR-typ i svaret (null = SDR), tonemap: HDR → SDR. Stämmer det inte blir
// det ett serverfel – annars spelade "tonmappad H.264" en HEVC-remux utan att någon märkte det (macOS, ffmpeg 9.0).
// diag: HDR-remux – spelas också som underlag med medialistan direkt, med CODECS i mastern och utan VIDEO-RANGE, så
// att ett fel visar om det är mastern (variantvalet), initsegmentet eller avkodaren AVPlayer stannar på.
// hdrOnly: kräver en maskin som kan spela HDR (AVPlayer.eligibleForHDRPlayback). Apparna skickar hdr=1 bara då
// (AppModel.capabilities), Safari bara med (dynamic-range: high). GitHubs virtuella Mac kan inte: där väljer AVPlayer
// bort varianter med VIDEO-RANGE (-1002) och PQ avkodas inte (-12927), så fallen blir underlag. Det appen skickar på
// en sådan enhet (hdr=0) provas av tonmappningsfallen, som alltid krävs.
const ALL = [
  { name: 'HEVC HDR10 fMP4-remux (PQ, E-AC-3)', src: 'hevc-hdr10', q: SAFARI + '&hdr=1', want: 'remux', hdr: 'hdr10', diag: true, hdrOnly: true },
  { name: 'HLG fMP4-remux', src: 'hevc-hlg', q: SAFARI + '&hdr=1&force=hls', want: 'remux', hdr: 'hlg', diag: true, hdrOnly: true },
  { name: 'Dolby Vision 8.1 fMP4-remux (hvc1)', src: 'dv81', q: SAFARI + '&hdr=1&force=hls', want: 'remux', hdr: 'dovi', diag: true, hdrOnly: true },
  { name: 'HLG → tonmappad H.264 (SDR-skärm)', src: 'hevc-hlg', q: SAFARI + '&hdr=0', want: 'transcode', tonemap: true },
  { name: 'Dolby Vision 8.1 → tonmappad H.264 (iOS-appen utan HDR)', src: 'dv81', q: IOS_APP.replace('hdr=1', 'hdr=0'), want: 'transcode', tonemap: true },
  { name: 'HEVC 8 bit fMP4-remux, E-AC-3 orört', src: 'hevc-8', q: SAFARI + '&hdr=1', want: 'remux', hdr: null },
  // Main 10 utan HDR: skiljer "10 bitar går inte att avkoda här" från "HDR-märkningen stoppar"
  { name: 'Underlag: HEVC 10 bit SDR fMP4-remux', src: 'hevc-10-sdr', q: SAFARI + '&hdr=1', want: 'remux', hdr: null, required: false },
  { name: 'H.264 High 10 → omkodad H.264', src: 'h264-hi10', q: SAFARI + '&hdr=0', want: 'transcode' },
  { name: 'HDR10 → tonmappad H.264 (SDR-skärm)', src: 'hevc-hdr10', q: SAFARI + '&hdr=0', want: 'transcode', tonemap: true },
  { name: 'H.264 TS-remux, AC-3 → AAC (iOS-appen före 1.7.7)', src: 'h264-mkv-opengop', q: IOS_OLD, want: 'remux', fmt: 'ts' },
  { name: 'H.264 fMP4-remux, AC-3 5.1 orört (iOS-appen)', src: 'h264-mkv-opengop', q: IOS_APP, want: 'remux', fmt: 'fmp4', audio: 'ac-3' },
  { name: 'H.264 TS-remux med AC-3 orört (tvOS-appen före 1.7.7)', src: 'h264-mkv-opengop', q: TV_OLD, want: 'remux', fmt: 'ts', required: false },
  { name: 'H.264 med öppen GOP och AC-3 orört i fMP4-remux (tvOS-appen)', src: 'h264-mkv-opengop', q: TV_APP, want: 'remux', fmt: 'fmp4', audio: 'ac-3', required: false },
  { name: 'H.264 TS-remux med AC-3 orört, stängd GOP (tvOS-appen)', src: 'h264-ac3-lang', q: TV_APP, want: 'remux', fmt: 'ts', iframes: true },
  // Förhandsbilder i tidslinjen: mastern har I-frame-spellistan (iframes.js) – AVPlayer ska kunna snabbspola (rate 8)
  // fMP4-ström: ingen I-frame-spellista som standard – med den snabbspolade AVPlayer bara till första bilden (10 s) och
  // stannade (december 2026). Fallet visar att mastern utelämnar den och att snabbspolningen inte fastnar.
  { name: 'Ingen I-frame-spellista med H.264 fMP4-remux och AC-3 (iOS-appen)', src: 'h264-ac3-lang', q: IOS_APP, want: 'remux', fmt: 'fmp4', iframes: false },
  { name: 'I-frame-spellista: omkodning (iOS-appen), snabbspolning', src: 'h264-ac3-lang', q: IOS_APP + '&force=transcode&q=480', want: 'transcode', iframes: true },
  { name: 'Underlag: utan I-frame-spellista (inte AVPlayer) – snabbspolning', src: 'h264-ac3-lang', q: NOT_APPLE + '&force=hls', want: 'remux', iframes: false, required: false },
  { name: 'DTS 5.1 → AAC i TS', src: 'scope-dts', q: SAFARI + '&hdr=0', want: 'remux' },
  { name: 'Utanför hemmet: ABR-master', src: 'h264-mp4', q: SAFARI + '&hdr=0&bw=2500', remote: true, want: 'transcode' },
  { name: 'Omkodning 360p', src: 'h264-mp4', q: SAFARI + '&hdr=0&force=transcode&q=360', want: 'transcode' },
  { name: 'PGS inbränd (iOS-appen)', src: 'h264-mkv-opengop', q: IOS_APP + '&sub=e4', want: 'transcode' }
];
// Fortsätt titta vid 14 s (30 s långa källor): flow som i AVPlayerCheck.swift – app (withStart + seek), safari (servern
// lägger till xs vid nhls=1, ingen seek), plain (kontroll utan xs: ska börja på segment 0, annars mäter loggen fel).
// restartAt: spolning i en omkodning, omstart vid målet (/playback med start= och prev=). want: läget servern ska välja.
const START = [
  { name: 'Fortsätt titta: Safari, HEVC fMP4-remux från 14 s', src: 'hevc-8', q: SAFARI + '&hdr=1', flow: 'safari', start: 14, want: 'remux' },
  // Öppen GOP som inte går att börja mitt i ('tc', opengop.js): i en TS-remux kom AVPlayers bild först vid 26 s
  // (ljudet spelade från 14 s) – med och utan seek, med seek-tolerans 0 och med ra=. Servern kodar därför om.
  // Med avp=1 (Apple TV) och nhls=1 (iPhone, Safari).
  { name: 'Fortsätt titta: iOS-appen före 1.7.7, H.264 med öppen GOP från 14 s (omkodas)', src: 'h264-mkv-opengop', q: IOS_OLD, flow: 'app', start: 14, want: 'transcode' },
  { name: 'Fortsätt titta: tvOS-appen före 1.7.7 (xs från appen), öppen GOP med AC-3 från 14 s (omkodas)', src: 'h264-mkv-opengop', q: TV_OLD, flow: 'app', start: 14, want: 'transcode', required: false },
  // fmp4=1: öppen GOP remuxas till fMP4 från nyckelbilden före positionen i stället för att kodas om (APPLE_OPENGOP_FMP4)
  { name: 'Fortsätt titta: iOS-appen, H.264 med öppen GOP från 14 s i fMP4-remux', src: 'h264-mkv-opengop', q: IOS_APP, flow: 'app', start: 14, want: 'remux', required: false },
  { name: 'Fortsätt titta: tvOS-appen, H.264 med öppen GOP från 14 s i fMP4-remux', src: 'h264-mkv-opengop', q: TV_APP, flow: 'app', start: 14, want: 'remux', required: false },
  { name: 'Fortsätt titta: iOS-appen, öppen GOP där ra räcker, från 14 s i fMP4-remux', src: 'h264-opengop-ra', q: IOS_APP, flow: 'app', start: 14, want: 'remux', required: false },
  { name: 'Fortsätt titta: iOS-appen, H.264 med Dolby (stängd GOP) från 40 s i fMP4-remux', src: 'h264-ac3-lang', q: IOS_APP, flow: 'app', start: 40, want: 'remux' },
  { name: 'Fortsätt titta: Safari, H.264 med öppen GOP från 14 s (omkodas)', src: 'h264-mkv-opengop', q: SAFARI + '&hdr=0', flow: 'safari', start: 14, want: 'transcode', required: false },
  // Öppen GOP där ra räcker ('ra'): som TS-remux kom bilden vid 24,9 s – omkodas också för AVPlayer
  { name: 'Fortsätt titta: iOS-appen före 1.7.7, öppen GOP där ra räcker, från 14 s (omkodas)', src: 'h264-opengop-ra', q: IOS_OLD, flow: 'app', start: 14, want: 'transcode' },
  // Stängd GOP i TS: spellistans EXT-X-START börjar vid 14 s; appens seek (före needsSeek) flyttade starten till 12 s
  { name: 'Fortsätt titta: iOS-appen, H.264 TS-remux (stängd GOP) från 14 s', src: 'h264-mp4', q: IOS_APP + '&force=hls', flow: 'app', start: 14, want: 'remux' },
  { name: 'Underlag: appen före needsSeek (alltid seek), TS-remux (stängd GOP) från 14 s', src: 'h264-mp4', q: IOS_APP + '&force=hls', flow: 'oldapp', start: 14, want: 'remux', required: false },
  { name: 'Fortsätt titta: Safari, omkodning från 14 s, spolning till 24 s', src: 'h264-hi10', q: SAFARI + '&hdr=0', flow: 'safari', start: 14, restartAt: 24, want: 'transcode' },
  { name: 'Fortsätt titta: iOS-appen, omkodning från 14 s, spolning till 24 s', src: 'h264-hi10', q: IOS_APP, flow: 'app', start: 14, restartAt: 24, want: 'transcode' },
  { name: 'Fortsätt titta: tvOS-appen, omkodning från 14 s, spolning till 24 s', src: 'h264-hi10', q: TV_APP, flow: 'app', start: 14, restartAt: 24, want: 'transcode', required: false },
  // Spolning i en TS-remux från början (0 → 20 s). Med AVPlayers egen seek (reglaget i AVPlayerViewController, Safari)
  // fastnade bilden utanför bufferten i en fil med öppen GOP: tiden stod still vid nyckelbilden före målet i 150 s
  // (16,0 s 'tc', 13,4 s 'ra'), inom bufferten kom bilden efter 0,5 s. Servern svarar därför med gop även till AVPlayer,
  // och appen (SeekCore.gopRestart) och Safari (video.js) startar om strömmen vid målet – den omkodas (wantSeek).
  // forwardBuffer 3 håller målet utanför bufferten; seekBuffered väntar tills målet är buffrat. oldapp = före rättelsen.
  { name: 'Spolning: iOS-appen före 1.7.7, öppen GOP-remux, till 20 s utanför bufferten (omstart, omkodas)', src: 'h264-mkv-opengop', q: IOS_OLD, flow: 'app', start: 0, seekTo: 20, forwardBuffer: 3, want: 'remux', wantSeek: 'transcode' },
  { name: 'Spolning: tvOS-appen före 1.7.7, öppen GOP där ra räcker, till 20 s utanför bufferten (omstart, omkodas)', src: 'h264-opengop-ra', q: TV_OLD, flow: 'app', start: 0, seekTo: 20, forwardBuffer: 3, want: 'remux', wantSeek: 'transcode' },
  // fmp4=1: öppen GOP i fMP4-remux, AVPlayers egen seek (ingen omstart)
  { name: 'Spolning: iOS-appen, öppen GOP i fMP4-remux, till 20 s utanför bufferten (AVPlayers seek)', src: 'h264-mkv-opengop', q: IOS_APP, flow: 'app', start: 0, seekTo: 20, forwardBuffer: 3, want: 'remux', wantSeek: null, required: false },
  { name: 'Spolning: tvOS-appen, öppen GOP där ra räcker i fMP4-remux, till 20 s utanför bufferten (AVPlayers seek)', src: 'h264-opengop-ra', q: TV_APP, flow: 'app', start: 0, seekTo: 20, forwardBuffer: 3, want: 'remux', wantSeek: null, required: false },
  { name: 'Spolning: Safari, öppen GOP-remux, till 20 s utanför bufferten (omladdning, omkodas)', src: 'h264-mkv-opengop', q: SAFARI + '&hdr=0', flow: 'safari', start: 0, seekTo: 20, forwardBuffer: 3, want: 'remux', wantSeek: 'transcode' },
  { name: 'Spolning: iOS-appen före 1.7.7, öppen GOP-remux, till 20 s inom bufferten (AVPlayers seek)', src: 'h264-mkv-opengop', q: IOS_OLD, flow: 'app', start: 0, seekTo: 20, seekBuffered: true, want: 'remux', wantSeek: null },
  { name: 'Spolning: iOS-appen, stängd GOP i TS-remux, till 20 s utanför bufferten (AVPlayers seek)', src: 'h264-mp4', q: IOS_APP + '&force=hls', flow: 'app', start: 0, seekTo: 20, forwardBuffer: 3, want: 'remux', wantSeek: null },
  { name: 'Underlag: appen före rättelsen, öppen GOP-remux, till 20 s utanför bufferten (AVPlayers seek)', src: 'h264-mkv-opengop', q: IOS_OLD, flow: 'oldapp', start: 0, seekTo: 20, forwardBuffer: 3, want: 'remux', required: false },
  { name: 'Underlag: appen före rättelsen, öppen GOP-remux, till 20 s direkt efter starten (AVPlayers seek, vanlig buffert)', src: 'h264-mkv-opengop', q: IOS_OLD, flow: 'oldapp', start: 0, seekTo: 20, seekEarly: true, want: 'remux', required: false },
  { name: 'Kontroll: utan xs börjar AVPlayer på segment 0', src: 'h264-mp4', q: IOS_APP + '&force=hls', flow: 'plain', start: 14, want: 'remux' }
];
// Öppen GOP där ra räcker (x264 med fast antal B-bilder, som FILM i test/open-gop-seek.test.js) – bara här
const EXTRA = [{ id: 'h264-opengop-ra', ext: '.mkv', fast: true, openGop: true,
  args: () => ['-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=25:d=30', '-f', 'lavfi', '-i', 'sine=f=440:r=48000:d=30', '-map', '0', '-map', '1',
    '-c:v', 'libx264', '-preset', 'superfast', '-bf', '2', '-x264-params', 'keyint=48:min-keyint=4:open-gop=1:b-pyramid=normal:scenecut=0:b-adapt=0',
    '-pix_fmt', 'yuv420p', '-c:a', 'ac3', '-b:a', '192k'] },
  // 95 s (förhandsbilder görs bara för filer över 60 s) med stängd GOP och AC-3 5.1: I-frame-spellistan och Dolby i fMP4
  { id: 'h264-ac3-lang', ext: '.mkv', fast: true, dur: 95,
    args: () => ['-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=24000/1001:d=95', '-f', 'lavfi', '-i', 'sine=f=440:r=48000:d=95,volume=0.5', '-map', '0', '-map', '1',
      '-c:v', 'libx264', '-preset', 'superfast', '-bf', '3', '-g', '48', '-keyint_min', '48', '-sc_threshold', '0', '-pix_fmt', 'yuv420p', '-c:a', 'ac3', '-b:a', '448k', '-ac', '6'] }];
// Maskinens förmåga (AVPlayerCheck --maskin). Utan AVPlayer (lokalt) antas HDR gå.
const machine = (() => {
  const av = arg('--avplayer');
  if (!av) return { hdr: true, text: null };
  const r = spawnSync(av, ['--maskin'], { encoding: 'utf8' });
  try { const j = JSON.parse(r.stdout.trim()); return { ...j, text: r.stdout.trim() }; } catch { return { hdr: true, text: `okänt (${(r.stderr || r.stdout || '').trim().slice(0, 200)})` }; }
})();
const CASES = (ONLY_START ? [] : ALL).map(c => c.hdrOnly && !machine.hdr ? { ...c, required: false } : c);
// Webbspelaren i WebKit: källa och förväntat läge (HEVC-remux om WebKit anger HEVC, annars omkodning)
const WEB = ONLY_START ? [] : [{ name: 'Webbspelaren: HEVC (remux om WebKit klarar HEVC)', src: 'hevc-8' }, { name: 'Webbspelaren: H.264 High 10 (omkodning)', src: 'h264-hi10', mode: 'transcode' }];

/**
 * Underlag för en HDR-remux (diag): samma ström tre gånger till, var och en med en egen uppspelning (pid) –
 * medialistan direkt (inget variantval i mastern), mastern med CODECS/SUPPLEMENTAL-CODECS ur initsegmentet (Apples
 * HLS-krav; servern skriver inga) och mastern utan VIDEO-RANGE. Mellanhanden svarar med de ändrade mastrarna.
 */
async function diagCases(c, id, dir) {
  const out = [];
  const open = async () => {
    const r = await srv.req(`/api/items/${id}/playback?${c.q}`, { auth: false, headers: { authorization: 'Bearer ' + appTok } });
    if (r.status !== 200) return null;
    const url = srv.base + r.data.url;
    const master = (await srv.req(url, { auth: false, raw: true })).data.toString();
    const v = parseMaster(master).variants[0];
    return v ? { r, url, master, pid: pidOf(url), variant: new URL(v.uri, url) } : null;
  };
  const viaProxy = (u) => proxy.base + u.pathname + u.search;
  const own = (o, text, tag) => {
    // Varianten med absolut adress genom mellanhanden – mastern ligger på en egen sökväg där
    const lines = text.split('\n').map(l => l && !l.startsWith('#') ? viaProxy(o.variant) : l);
    const p = `/lista/${o.pid}/master.m3u8`;
    proxy.lists.set(p, lines.join('\n'));
    fs.writeFileSync(path.join(dir, `master-${tag}.m3u8`), lines.join('\n'));
    return `${proxy.base}${p}?pid=${o.pid}`;
  };
  let o = await open();
  if (o) out.push({ name: `Underlag: ${c.name} – medialistan direkt`, url: viaProxy(o.variant), required: false });
  o = await open();
  if (o) {
    try {
      const media = (await srv.req(o.variant.href, { auth: false, raw: true })).data.toString();
      const map = /#EXT-X-MAP:URI="([^"]+)"/.exec(media)?.[1];
      const init = (await srv.req(new URL(map, o.variant).href, { auth: false, raw: true })).data;
      const { codecs, supplemental } = codecsOf(init);
      const attr = `,CODECS="${codecs.join(',')}"${supplemental ? `,SUPPLEMENTAL-CODECS="${supplemental}"` : ''}`;
      const text = o.master.replace(/^(#EXT-X-STREAM-INF:.*)$/m, `$1${attr}`);
      out.push({ name: `Underlag: ${c.name} – master med ${attr.slice(1).replace(/"/g, '')}`, url: own(o, text, 'codecs'), required: false });
    } catch (e) { results.push({ tool: 'AVPlayer', name: `Underlag: ${c.name} – master med CODECS`, ok: false, required: false, detail: 'initsegmentet gick inte att läsa: ' + e.message }); }
  }
  o = await open();
  if (o) out.push({ name: `Underlag: ${c.name} – master utan VIDEO-RANGE`, url: own(o, o.master.replace(/,VIDEO-RANGE=[A-Z0-9]+/, ''), 'utan-range'), required: false });
  return out;
}
/** Vilka filer AVPlayer hämtade i strömmen (mellanhandens logg för pid): "master.m3u8 200, index.m3u8 200, …" */
function fetched(url) {
  const pid = pidOf(url);
  const rows = pid ? proxy.log.filter(r => r.pid === pid) : [];
  if (!rows.length) return 'hämtade ingenting genom mellanhanden';
  const list = rows.slice(0, 6).map(r => `${r.file} ${r.status || '–'}`);
  return 'hämtade: ' + list.join(', ') + (rows.length > 6 ? ` … (${rows.length} begäranden)` : '');
}

/** Startfallets rad: AVPlayers position (inom 2 s) och segmentloggen (första segmentet vid positionen, inte 0) */
function startRow(c, x) {
  const f = (v) => v == null ? '–' : (+v).toFixed(1);
  const plain = c.flow === 'plain';
  const j1 = judgeStart({ log: proxy.log, playlists: proxy.playlists, pid: pidOf(x.url), start: c.start, expectZero: plain || !c.start });
  const j2 = c.restartAt ? judgeStart({ log: proxy.log, playlists: proxy.playlists, pid: pidOf(x.restartUrl), start: c.restartAt }) : null;
  const modeOk = !c.want || x.mode === c.want;
  const restartModeOk = !c.wantRestart || x.restartMode === c.wantRestart;
  // wantSeek: läget efter omstarten vid spolningen, null = ingen omstart (AVPlayers seek); saknas = kontrolleras inte
  const seekModeOk = c.wantSeek === undefined || (x.seekRestart ?? null) === c.wantSeek;
  const parts = [`${x.mode || '?'}: start ${c.start} s → bild vid ${f(x.startPos)} s efter ${f(x.startWait)} s (readyToPlay vid ${f(x.readyPos)} s); ${j1.detail}`];
  if (c.seekTo != null) parts.push(`spolning ${c.seekTo} s (buffrat ${x.seekBufferedAt || '–'}, gop ${x.gop || '–'}, ${x.seekRestart ? 'omstart: ' + x.seekRestart : 'AVPlayers seek'}) → bild vid ${f(x.seekPos)} s efter ${f(x.seekWait)} s (bildens tid ${f(x.seekFrameAt)} s)`);
  if (!seekModeOk) parts.push(`spolningen gav ${x.seekRestart ? 'omstart med ' + x.seekRestart : 'AVPlayers seek'}, väntat ${c.wantSeek ? 'omstart med ' + c.wantSeek : 'AVPlayers seek'}`);
  if (c.restartAt) parts.push(`omstart ${c.restartAt} s (${x.restartMode || '?'}) → bild vid ${f(x.restartPos)} s efter ${f(x.restartWait)} s; ${j2.detail}`);
  if (!modeOk) parts.push(`läget blev ${x.mode || 'inget'}, väntat ${c.want}`);
  if (!restartModeOk) parts.push(`omstarten blev ${x.restartMode || 'inget'}, väntat ${c.wantRestart}`);
  if (x.error) parts.push(x.error);
  if (x.errorLog?.length) parts.push(x.errorLog.join('; '));
  return { tool: 'AVPlayer', name: c.name, ok: !!x.ok && j1.ok && (!j2 || j2.ok) && modeOk && restartModeOk && seekModeOk, required: x.required, detail: parts.join(' – '),
    start: { asked: c.start, pos: x.startPos ?? null, wait: x.startWait ?? null, segs: j1.order, restart: c.restartAt ? { asked: c.restartAt, mode: x.restartMode ?? null, pos: x.restartPos ?? null, wait: x.restartWait ?? null, segs: j2.order } : null,
      seek: c.seekTo != null ? { asked: c.seekTo, restart: x.seekRestart ?? null, buffered: x.seekBufferedAt ?? null, pos: x.seekPos ?? null, wait: x.seekWait ?? null, frame: x.seekFrameAt ?? null } : null } };
}

const results = [];
const root = path.join(OUT, 'server');
fs.mkdirSync(root, { recursive: true });
const sources = linkLibrary(await generate({ ids: [...new Set([...CASES, ...WEB, ...START].map(c => c.src))], sources: [...SOURCES, ...EXTRA], log: console.log }), path.join(root, 'media', 'Filmer'));
const srv = await startServer({ root, media: path.join(root, 'media') });
// AVPlayer når servern genom mellanhanden i startfallen, så att varje segment den hämtar loggas
const proxy = await segmentProxy(srv.base);
let exitCode = 0, appTok = null;
try {
  const list = await srv.setup();
  const idOf = (src) => list.find(i => i.title === sources.find(s => s.id === src)?.title)?.id;
  const token = appTok = await srv.appToken();
  // ---- strömmarna (med mediatoken i URL:en, som apparna) ----
  // AVPlayer går genom mellanhanden även här, så att det syns vilka filer den hämtade innan den gav upp
  const cases = [];
  // HDR-remuxfallen på en maskin som inte kan spela HDR spelas sist: AVPlayer väljer där SDR-varianten bredvid
  // HDR-remuxen (ärende #6), och dess tonmappning med processorn (lutrgb) pågår en stund efteråt. Före de krävda fallen
  // tog den så mycket av maskinens tre kärnor att spolningen i tonmappningsfallen inte hann (-12889, körning 52153824426).
  const late = [];
  const playback = (c, id) => srv.req(`/api/items/${id}/playback?${c.q}`, { auth: false, headers: { authorization: 'Bearer ' + token, ...(c.remote ? { 'x-forwarded-for': '81.2.3.4' } : {}) } });
  for (const c of CASES) {
    const id = idOf(c.src);
    const required = c.required !== false;
    if (!id) { results.push({ tool: 'server', name: c.name, ok: false, required, detail: `källan ${c.src} saknas` }); continue; }
    const r = await playback(c, id);
    if (r.status !== 200 || r.data.mode === 'direct') { results.push({ tool: 'server', name: c.name, ok: false, required, detail: `playback ${r.status} ${r.data.mode || JSON.stringify(r.data)}` }); continue; }
    const wrong = [];
    if (c.want && r.data.mode !== c.want) wrong.push(`läget blev ${r.data.mode}, väntat ${c.want}`);
    if (c.hdr !== undefined && (r.data.hdr ?? null) !== c.hdr) wrong.push(`HDR i svaret ${r.data.hdr ?? 'inget'}, väntat ${c.hdr ?? 'inget'}`);
    if (c.tonemap && !r.data.tonemap) wrong.push(`ingen tonmappning (källans HDR enligt servern: ${r.data.hdr ?? 'inget'})`);
    if (c.fmt && new URL(r.data.url, srv.base).searchParams.get('fmt') !== c.fmt) wrong.push(`formatet blev ${new URL(r.data.url, srv.base).searchParams.get('fmt')}, väntat ${c.fmt}`);
    if (wrong.length) results.push({ tool: 'server', name: c.name, ok: false, required, detail: `${wrong.join(', ')} – ${r.data.reasons.join(', ')}` });
    const url = srv.base + r.data.url;
    const dir = path.join(OUT, 'hls', c.name.replace(/[^\wåäöÅÄÖ.-]+/g, '_'));
    fs.mkdirSync(dir, { recursive: true });
    let master = (await srv.req(url, { auth: false, raw: true })).data.toString();
    // I-frame-spellistan görs i bakgrunden första gången filen spelas: vänta tills mastern har den (högst 60 s)
    for (let i = 0; c.iframes && i < 120 && !master.includes('#EXT-X-I-FRAME-STREAM-INF'); i++) {
      await new Promise(r => setTimeout(r, 500));
      master = (await srv.req(url, { auth: false, raw: true })).data.toString();
    }
    if (c.iframes === true && !master.includes('#EXT-X-I-FRAME-STREAM-INF')) wrong.push('mastern fick ingen I-frame-spellista');
    if (c.iframes === false && master.includes('#EXT-X-I-FRAME-STREAM-INF')) wrong.push('mastern fick en I-frame-spellista fast fallet väntar sig ingen');
    if (wrong.length && !results.some(x => x.name === c.name)) results.push({ tool: 'server', name: c.name, ok: false, required, detail: wrong.join(', ') });
    fs.writeFileSync(path.join(dir, 'master.m3u8'), master);
    const ifu = /#EXT-X-I-FRAME-STREAM-INF:.*URI="([^"]+)"/.exec(master)?.[1];
    if (ifu) fs.writeFileSync(path.join(dir, 'iframes.m3u8'), (await srv.req(new URL(ifu, url).href, { auth: false, raw: true })).data);
    fs.writeFileSync(path.join(dir, 'playback.json'), JSON.stringify(r.data, null, 2));
    const v = parseMaster(master).variants[0];
    if (v) fs.writeFileSync(path.join(dir, 'variant.m3u8'), (await srv.req(new URL(v.uri, url).href, { auth: false, raw: true })).data);
    // Snabbspolningsfallen: stoppa omkodningen som hämtningarna ovan startade (95 s film), så att den inte tar
    // processorn från fallen före (tonmappningen hann inte spola, -12889). AVPlayer startar den igen med samma pid.
    if (c.iframes != null) {
      const pid = new URL(r.data.url, srv.base).searchParams.get('pid');
      await srv.req(`/api/stream/${id}/stop?pid=${pid}`, { method: 'POST', auth: false, headers: { authorization: 'Bearer ' + token } }).catch(() => {});
    }
    const to = c.hdrOnly && !machine.hdr ? late : cases;
    to.push({ name: c.name, url: proxy.base + r.data.url, required, mode: r.data.mode, reasons: r.data.reasons, ...(c.iframes != null ? { iframes: c.iframes } : {}), ...(c.audio ? { audio: c.audio } : {}) });
    console.log(`[fall] ${c.name}: ${r.data.mode} – ${r.data.reasons.join(', ')}`);
    if (c.diag && r.data.mode === 'remux') to.push(...await diagCases(c, id, dir));
  }
  // Startposition: AVPlayerCheck frågar /playback själv (med Bearer-token, som appen) när fallet spelas
  for (const c of START) {
    const id = idOf(c.src);
    if (!id) { results.push({ tool: 'server', name: c.name, ok: false, required: c.required !== false, detail: `källan ${c.src} saknas` }); continue; }
    cases.push({ name: c.name, api: `${proxy.base}/api/items/${id}/playback?${c.q}`, bearer: token, start: c.start, restartAt: c.restartAt, flow: c.flow, seekTo: c.seekTo, seekBuffered: c.seekBuffered, seekEarly: c.seekEarly, forwardBuffer: c.forwardBuffer, required: c.required !== false });
  }
  cases.push(...late);
  fs.writeFileSync(path.join(OUT, 'fall.json'), JSON.stringify(cases, null, 2));

  // ---- mediastreamvalidator (Apples HLS-verktyg; finns bara om de installerats på maskinen) ----
  if (spawnSync('sh', ['-c', 'command -v mediastreamvalidator']).status === 0) {
    const vd = path.join(OUT, 'mediastreamvalidator');
    fs.mkdirSync(vd, { recursive: true });
    for (const c of cases.filter(x => x.url)) {
      const json = path.join(vd, c.name.replace(/[^\w.-]+/g, '_') + '.json');
      const r = await sh('mediastreamvalidator', ['-O', json, c.url], { timeout: 10 * 60e3 });
      fs.writeFileSync(json.replace(/\.json$/, '.txt'), r.out);
      const mustFix = (r.out.match(/must fix/gi) || []).length;
      // Utan STRICT är det underlag: rapporten sparas men stoppar inte jobbet
      results.push({ tool: 'mediastreamvalidator', name: c.name, ok: r.code === 0 && !mustFix, required: process.env.APPLE_VALIDATOR_STRICT === '1' && c.required, detail: `kod ${r.code}, ${mustFix} "must fix"` });
      if (spawnSync('sh', ['-c', 'command -v hlsreport']).status === 0) await sh('hlsreport', ['-o', json.replace(/\.json$/, '.html'), json]);
    }
  } else results.push({ tool: 'mediastreamvalidator', name: 'finns inte på maskinen', ok: true, required: false, detail: 'HTTP Live Streaming Tools kräver Apple-ID – AVFoundation används i stället' });

  // ---- AVFoundation (AVPlayer) ----
  const av = arg('--avplayer');
  // Bakgrundsjobben efter genomsökningen (förhandsbilder, nyckelbilder, hälsokontroll) tar processorn från omkodningen
  // i de första fallen: vänta tills de är klara (högst 2 min)
  for (let i = 0; av && i < 240; i++) {
    const j = await srv.req('/api/jobs').catch(() => null);
    if (!j?.data?.jobs?.length) break;
    if (i === 0) console.log(`[jobb] väntar på ${j.data.jobs.map(x => x.kind).join(', ')}`);
    await new Promise(r => setTimeout(r, 500));
  }
  if (av) {
    const res = path.join(OUT, 'avplayer.json');
    const r = await sh(av, [path.join(OUT, 'fall.json'), res], { timeout: 40 * 60e3 });
    let rows = [];
    try { rows = JSON.parse(fs.readFileSync(res, 'utf8')); } catch { results.push({ tool: 'AVPlayer', name: 'körningen', ok: false, required: true, detail: `avslutades med ${r.code} utan resultat` }); }
    // Maskinen (AVPlayerCheck skriver en rad först): HDR-uppspelning och HEVC-avkodning i hårdvara
    const line = /^\[maskin\] (.*)$/m.exec(r.out)?.[1];
    if (line) results.push({ tool: 'AVPlayer', name: 'maskinen', ok: true, required: false, detail: line + (machine.hdr ? '' : ' – kan inte spela HDR: HDR-remuxfallen är underlag') });
    for (const x of rows) {
      const sc = START.find(c => c.name === x.name);
      if (sc) { results.push(startRow(sc, x)); continue; }
      const c = cases.find(y => y.name === x.name);
      const ff = x.fastForward != null ? `, snabbspolning ${x.fastForward ? 'möjlig' : 'inte möjlig'} (bakåt ${x.fastReverse ? 'ja' : 'nej'}), rate 8: ${(x.ffFrom ?? 0).toFixed(1)} → ${(x.ffTo ?? 0).toFixed(1)} s` : '';
      const au = c?.audio && !x.codecs.some(k => k.includes(c.audio)) ? ` – ljudet är inte ${c.audio}` : '';
      results.push({ tool: 'AVPlayer', name: x.name, ok: x.ok && !au, required: x.required, detail: `${x.status}, ${x.played.toFixed(1)} s + ${x.seekPlayed.toFixed(1)} s efter spolning, ${x.frames} bilder, ${x.size} ${x.codecs.join(' ')}${ff}${au}${x.error ? ' – ' + x.error : ''}${x.errorLog.length ? ' – ' + x.errorLog.join('; ') : ''}${!x.ok && c?.url ? ' – ' + fetched(c.url) : ''}` });
    }
    fs.writeFileSync(path.join(OUT, 'segmentlogg.json'), JSON.stringify({ log: proxy.log, playlists: Object.fromEntries(proxy.playlists) }, null, 2));
  }

  // ---- WebKit (Playwright): webbspelaren ----
  const pwDir = arg('--webkit');
  if (pwDir) {
    const { webkit } = createRequire(path.join(path.resolve(pwDir), 'package.json'))('playwright');
    const browser = await webkit.launch();
    const ctx = await browser.newContext({ baseURL: srv.base });
    const login = await ctx.request.post('/api/login', { data: { name: 'admin', password: PW } });
    if (!login.ok()) throw new Error('inloggning i WebKit misslyckades: ' + login.status());
    for (const w of WEB) {
      const page = await ctx.newPage();
      const logs = [];
      page.on('console', m => { if (m.type() === 'error') logs.push(m.text()); });
      page.on('pageerror', e => logs.push(String(e)));
      let row = { tool: 'WebKit', name: w.name, ok: false, required: true };
      try {
        await page.goto('/');
        await page.waitForSelector('#player', { state: 'attached', timeout: 30000 });
        await page.waitForLoadState('networkidle').catch(() => {});
        const caps = await page.evaluate(() => { const v = document.createElement('video'); return { hls: v.canPlayType('application/vnd.apple.mpegurl'), hevc: v.canPlayType('video/mp4; codecs="hvc1.1.6.L120.90"'), mse: !!window.MediaSource }; });
        await page.evaluate(async (id) => { const m = await import('/js/player/video.js'); m.play(id); }, idOf(w.src));
        await page.waitForSelector('#vid', { state: 'attached', timeout: 30000 });
        await page.evaluate(() => { const v = document.querySelector('#vid'); v.muted = true; v.play().catch(() => {}); });
        const state = () => page.evaluate(() => { const v = document.querySelector('#vid'); return { t: v?.currentTime || 0, err: v?.error ? `${v.error.code} ${v.error.message}` : null, mode: document.querySelector('#pmode')?.textContent || '', native: !!v?.src && !v.src.startsWith('blob:') }; });
        await page.waitForFunction(() => { const v = document.querySelector('#vid'); return v && (v.error || v.currentTime > 3); }, null, { timeout: 120000 }).catch(() => {});
        const a = await state();
        await page.evaluate(() => { const v = document.querySelector('#vid'); v.currentTime = Math.max(0, (v.duration || 30) / 2); });
        await page.waitForFunction((t0) => { const v = document.querySelector('#vid'); return v && (v.error || v.currentTime > t0 + 2); }, Math.max(0, 15), { timeout: 120000 }).catch(() => {});
        const b = await state();
        const wantMode = w.mode === 'transcode' ? /Omkodning/ : caps.hevc ? /Remux/ : /Omkodning/;
        row.ok = !a.err && !b.err && a.t > 3 && b.t > 17 && wantMode.test(a.mode);
        row.detail = `${a.mode} (${a.native ? 'Safaris egen HLS' : 'hls.js/MSE'}), WebKit: HLS "${caps.hls}", HEVC "${caps.hevc}"; spelat till ${a.t.toFixed(1)} s, efter spolning ${b.t.toFixed(1)} s${a.err || b.err ? ', MediaError ' + (a.err || b.err) : ''}${logs.length ? ', konsolfel: ' + logs.slice(0, 3).join(' | ') : ''}`;
      } catch (e) { row.detail = e.message; }
      await page.screenshot({ path: path.join(OUT, `webkit-${w.src}.png`) }).catch(() => {});
      results.push(row);
      await page.close();
    }
    await browser.close();
  }
} catch (e) {
  console.error(e);
  results.push({ tool: 'körning', name: 'undantag', ok: false, required: true, detail: e.message });
} finally {
  await proxy.stop();
  await srv.stop();
  try { fs.copyFileSync(srv.logFile, path.join(OUT, 'server.log')); } catch {}
}

// ---- sammanfattning ----
const lines = ['| Verktyg | Fall | Resultat | Detaljer |', '|---|---|---|---|',
  ...results.map(r => `| ${r.tool} | ${r.name} | ${r.ok ? 'ok' : r.required === false ? 'obs' : '**FEL**'} | ${String(r.detail || '').replace(/\|/g, '/')} |`)];
fs.writeFileSync(path.join(OUT, 'sammanfattning.md'), lines.join('\n') + '\n');
fs.writeFileSync(path.join(OUT, 'sammanfattning.json'), JSON.stringify(results, null, 2));
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, '## Testsamlingen på macOS\n\n' + lines.join('\n') + '\n');
console.log(lines.join('\n'));
if (results.some(r => !r.ok && r.required !== false)) exitCode = 1;
process.exit(exitCode);
