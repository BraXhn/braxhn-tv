import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { pipeline } from 'node:stream';
import { send, fail, MIME, streamFile, writeAtomic, lowPriority, clientIp, boundToParent, probeParentDeath } from './util.js';
import { CACHE, SUBS_DIR, getSetting } from './db.js';
import { fastKeyframes, keyframesComplete as kfVerify } from './keyframes.js';
import * as jobs from './jobs.js';
import { SubReader, vttParser } from './subreader.js';
import { ffcaps, ffReady, vulkanDevice } from './ffcaps.js';
import { autoMaxTranscodes } from './envcheck.js';
import { onSessionsEnded, noteRoot, rootsGone } from './auth.js';
import { dropLeading } from './tslead.js';
import * as opengop from './opengop.js';
import { reason } from './reasons.js';
import * as iframes from './iframes.js';
import { isStack, concatFile, stackSubs, joinVtt } from './stacks.js';

const pexec = promisify(execFile);
const SEG = 6; // målängd per HLS-segment i sekunder
// Omkodning börjar med korta segment (0, 2, 4 s) så att bilden kommer igång snabbare, sedan SEG s
const HEAD = [0, 2, 4];
// Med processorn är första segmentet bara 1 s (h1=1 i strömmens adress, se hlsParams): spelaren väntar på hela första
// segmentet, och kodningen av det är den största delen av starten (1080p: 0,5–0,8 s för 2 s med libx264 veryfast).
// Gränserna blir 0, 1, 2, 4, 6, 12 … Grafikkortens kodare behåller 2 s: deras egen GOP (GOP_SEC) ska dela alla gränser.
const FIRST_SHORT = 1;
// ffmpeg får bara läsa lokala filer (skydd mot skadliga mediefiler som försöker öppna nätverksadresser)
export const SAFE_IN = ['-protocol_whitelist', 'file,pipe'];
const m3uAttr = (v) => String(v ?? '').replace(/["\r\n,]/g, ' ').slice(0, 80);
export const TRANSCODE = process.env.TRANSCODE_DIR || path.join(os.tmpdir(), 'braxhn-tv-transcode');
// Rensa gamla sessioner från förra körningen – bara innehållet: mappen är ofta en monterad volym
// (/transcode i Docker) som användaren inte får ta bort, och ett fel här får aldrig stoppa starten
fs.mkdirSync(TRANSCODE, { recursive: true });
probeParentDeath().catch(() => {}); // omkodningarna dör med servern där det går (util.js boundToParent)
try {
  for (const f of fs.readdirSync(TRANSCODE)) {
    try { fs.rmSync(path.join(TRANSCODE, f), { recursive: true, force: true }); } catch (e) { console.warn('[hls] kunde inte rensa', f, e.message); }
  }
} catch (e) { console.warn('[hls] kunde inte läsa omkodningsmappen', TRANSCODE, e.message); }
// Grafikkortet behöver mer än så här många sekunder till första kodade bilden = något är fel (se slowStart)
const SLOW_START = 4;
// none | vaapi | nvenc | qsv | auto. Vanliga felskrivningar tolkas (nvidia/cuda → nvenc, intel/amd → vaapi, off/cpu → none);
// auto väljer efter enheterna i containern (NVIDIA-enhet → nvenc, /dev/dri → vaapi, annars processorn) – startprovet
// nedan avgör sedan om det verkligen fungerar.
export function hwFromEnv(v = process.env.HWACCEL, has = (f) => fs.existsSync(f)) {
  const s = String(v || 'none').trim().toLowerCase();
  const alias = { '': 'none', off: 'none', no: 'none', false: 'none', '0': 'none', cpu: 'none', software: 'none', nvidia: 'nvenc', cuda: 'nvenc', nvdec: 'nvenc',
    intel: 'vaapi', amd: 'vaapi', radeon: 'vaapi', va: 'vaapi', 'va-api': 'vaapi', quicksync: 'qsv', 'quick sync': 'qsv' }[s] ?? s;
  if (alias !== 'auto') return alias;
  if (has('/dev/nvidia0') || has('/dev/nvidiactl')) return 'nvenc';
  if (has(process.env.VAAPI_DEVICE || '/dev/dri/renderD128')) return 'vaapi';
  return 'none';
}
const HW_WANTED = hwFromEnv();
if (String(process.env.HWACCEL || '').trim().toLowerCase() === 'auto') console.log(`[hårdvara] HWACCEL=auto → ${HW_WANTED === 'none' ? 'inget grafikkort hittades, processorn används' : HW_WANTED}`);
// Hårdvaruomkodning som inte fungerar (t.ex. nvenc utan NVIDIA-drivrutin i containern: "Cannot load libcuda.so.1")
// får aldrig stoppa uppspelningen – då används processorn i stället och adminsidan visar varför.
let HW = HW_WANTED;
export const hwStatus = { wanted: HW_WANTED, active: HW_WANTED, error: null };
const HW_FAIL = /libcuda|nvenc|cuda|vaapi|va-api|qsv|libmfx|mfx|hwupload|hwaccel|Failed to (initiali[sz]e|open|create)|No (VA display|device|NVENC)|device (type|creation)|Error while opening encoder/i;
/** Begriplig åtgärd för de vanligaste felen (ffmpegs egna meddelanden är svåra att tolka) */
export function hwHint(err) {
  if (/libcuda|libnvidia-encode|Cannot load|cuInit|CUDA_ERROR_NO_DEVICE|no CUDA-capable/i.test(err))
    return 'containern når inte NVIDIA-drivrutinen. Installera pluginen Nvidia-Driver, lägg till --runtime=nvidia under Extra Parameters och sätt NVIDIA_VISIBLE_DEVICES=all och NVIDIA_DRIVER_CAPABILITIES=all (eller använd mallen braxhn-tv-nvidia.xml).';
  if (/API version|minimum required Nvidia driver|Driver does not support/i.test(err))
    return 'NVIDIA-drivrutinen är för gammal för ffmpeg i containern – uppdatera drivrutinen i pluginen Nvidia-Driver.';
  if (/OpenEncodeSessionEx|out of memory|incompatible client key/i.test(err))
    return 'grafikkortet tillåter inte fler samtidiga kodningar (vanligt på GeForce) eller används av något annat, t.ex. en annan mediaserver.';
  if (/vaapi|VA-API|renderD|\/dev\/dri|No VA display/i.test(err))
    return 'enheten /dev/dri saknas i containern – lägg till den under GPU-enhet (Intel/AMD).';
  // QSV (Intel Quick Sync): kräver Intel-grafik och /dev/dri – AMD och äldre Intel använder VA-API
  if (/qsv|mfx|libvpl|MFX session|unsupported \(-3\)|Error creating a MFX/i.test(err))
    return 'Quick Sync (QSV) fungerar inte här – den kräver Intel-grafik och /dev/dri i containern. Prova HWACCEL=vaapi (fungerar också med AMD och äldre Intel).';
  if (/spawn ffmpeg ENOENT|ENOENT/.test(err)) return 'ffmpeg saknas – den finns i Docker-imagen; vid egen installation: installera ffmpeg.';
  return null;
}
export function disableHw(reason) {
  if (HW === 'none') return;
  console.warn(`[hårdvara] ${HW} fungerar inte – använder processorn i stället. ${String(reason || '').split('\n').filter(Boolean).slice(-2).join(' ')}`);
  const tip = hwHint(String(reason || ''));
  if (tip) console.warn(`[hårdvara] Åtgärd: ${tip}`);
  hwStatus.hint = tip;
  hwStatus.error = String(reason || '').trim().split('\n').filter(Boolean).slice(-3).join(' ').slice(0, 400);
  HW = 'none'; hwStatus.active = 'none';
}
/** ffmpeg-argument som kodar en testbild med valt läge (none = processorn, libx264) */
export function hwTestArgs(mode, size = '256x144', dur = 0.2) {
  const src = ['-f', 'lavfi', '-i', `testsrc2=s=${size}:d=${dur}:r=25`];
  return { vaapi: ['-vaapi_device', process.env.VAAPI_DEVICE || '/dev/dri/renderD128', ...src, '-vf', 'format=nv12,hwupload', '-c:v', 'h264_vaapi'],
    nvenc: [...src, '-c:v', 'h264_nvenc'], qsv: [...src, '-vf', 'format=nv12', '-c:v', 'h264_qsv'],
    none: [...src, '-c:v', 'libx264', '-preset', process.env.X264_PRESET || 'veryfast'] }[mode] || null;
}
/**
 * Kort testkodning (installationsguiden): 720p i några sekunder med valt läge. Ändrar inte vad servern använder.
 * @returns {Promise<{ ok: boolean, mode: string, ms: number, fps: number, error?: string, hint?: string|null }>}
 */
export function testEncode(mode, seconds = 4) {
  const args = hwTestArgs(mode, '1280x720', seconds);
  if (!args) return Promise.resolve({ ok: false, mode, ms: 0, fps: 0, error: 'Okänt läge', hint: null });
  const t0 = Date.now();
  return new Promise(res => execFile('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-nostdin', ...args, '-f', 'null', '-'], { timeout: 60000 }, (e, _o, stderr) => {
    const ms = Date.now() - t0;
    if (e) { const err = String(stderr || e.message).trim().split('\n').filter(Boolean).slice(-3).join(' ').slice(0, 400); return res({ ok: false, mode, ms, fps: 0, error: err, hint: hwHint(err) }); }
    res({ ok: true, mode, ms, fps: Math.round(seconds * 25 / (ms / 1000)) });
  }));
}
// Hela kedjan på grafikkortet (som Plex): avkodning, skalning och färgkonvertering utan att varje bild hämtas till
// processorn och tillbaka. Utan det skalade processorn ner varje 4K-bild – det var den största skillnaden mot Plex.
// Testas vid start med de filter ffmpeg i imagen faktiskt har; misslyckas en riktig körning används processorfiltren
// (avkodning och kodning stannar på grafikkortet) resten av tiden.
export const gpuPipe = { cuda: false, cudaTm: false, vaapi: false };
// HDR-tonmappning på grafikkortet (sonderas vid start, i föredragen ordning per kedja). En körning som misslyckas
// stänger av just den vägen – nästa start tar nästa i ordningen och till sist processorn (zscale).
//  cuda          tonemap_cuda (finns bara i jellyfin-ffmpeg) direkt efter scale_cuda – bilderna lämnar aldrig kortet
//  placeboCuda   libplacebo (Vulkan) på den nedskalade bilden från scale_cuda – klarar Dolby Vision profil 5
//  openclCuda    tonemap_opencl på den nedskalade bilden (NVIDIA:s OpenCL)
//  placeboVaapi  libplacebo via hwmap från VA-API (Intel/AMD med Mesa-Vulkan) – klarar Dolby Vision profil 5
//  placeboSw     libplacebo i kedjor med processorfilter (inbränning, avflätning, QSV) när det finns ett grafikkort med Vulkan
//  openclSw      tonemap_opencl i samma kedjor
// Vulkan-enheten måste vara ett riktigt grafikkort: lavapipe (programvara) klarade 3 bilder/s i 1080p.
export const gpuTm = { cuda: false, placeboCuda: false, openclCuda: false, placeboVaapi: false, placeboSw: false, openclSw: false, vulkan: null };
// Sonderingar avbryts med SIGKILL: ffmpeg som hänger i en kodartråd (sett med SVT-AV1 i Debian 12) struntar i SIGTERM,
// och en kvarhängande process skulle hålla servern (och testerna) kvar
const PROBE = { killSignal: 'SIGKILL' };
const probeOk = (args, timeout = 20000) => new Promise(res => execFile('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-nostdin',
  ...args, '-f', 'null', '-'], { ...PROBE, timeout }, (e) => res(!e)));
const gpuProbe = (name, args) => probeOk([...args, '-frames:v', '2']).then(ok => { if (ok) gpuPipe[name] = true; });
function probeGpuPipe() {
  const src = ['-f', 'lavfi', '-i', 'testsrc2=s=640x360:d=0.2:r=25'];
  if (HW === 'nvenc') return Promise.all([
    gpuProbe('cuda', ['-init_hw_device', 'cuda=cu', '-filter_hw_device', 'cu', ...src, '-vf', 'format=nv12,hwupload,scale_cuda=320:180:format=nv12', '-c:v', 'h264_nvenc']),
    // HDR: skala på grafikkortet i 10 bitar, tonmappa den mindre bilden med processorn
    gpuProbe('cudaTm', ['-init_hw_device', 'cuda=cu', '-filter_hw_device', 'cu', ...src, '-vf', 'format=p010le,hwupload,scale_cuda=320:180:format=p010le,hwdownload,format=p010le,format=yuv420p', '-c:v', 'h264_nvenc'])]);
  if (HW === 'vaapi') return gpuProbe('vaapi', ['-vaapi_device', VAAPI_DEV_PROBE, ...src, '-vf', 'format=nv12,hwupload,scale_vaapi=w=320:h=180:format=nv12', '-c:v', 'h264_vaapi']);
  return Promise.resolve();
}
const VAAPI_DEV_PROBE = process.env.VAAPI_DEVICE || '/dev/dri/renderD128';
// Tonmappningsfilter – samma strängar i sonderingen som i omkodningen
const TONEMAP = process.env.TONEMAP || 'hable'; // hable | mobius | reinhard | bt2390
const PL_TM = { hable: 'hable', mobius: 'mobius', reinhard: 'reinhard', bt2390: 'bt.2390' }[process.env.TONEMAP] || 'bt.2390';
const plFilter = (fmt = 'yuv420p') => `libplacebo=colorspace=bt709:color_primaries=bt709:color_trc=bt709:range=tv:tonemapping=${PL_TM}:format=${fmt}`;
const oclFilter = () => `tonemap_opencl=tonemap=${TONEMAP === 'bt2390' ? 'hable' : TONEMAP}:desat=0:t=bt709:m=bt709:p=bt709:r=tv:format=nv12`;
const cudaTmFilter = () => `tonemap_cuda=tonemap=${TONEMAP}:t=bt709:m=bt709:p=bt709:format=nv12`;
const VK_DEV = ['-init_hw_device', 'vulkan=vk', '-filter_hw_device', 'vk'];
const OCL_DEV = ['-init_hw_device', 'opencl=ocl', '-filter_hw_device', 'ocl'];
const vaPlaceboDev = () => ['-init_hw_device', `vaapi=va:${VAAPI_DEV_PROBE}`, '-init_hw_device', 'vulkan=vk@va', '-filter_hw_device', 'va'];
async function probeTonemap() {
  if (HW === 'none' || process.env.GPU_TONEMAP === '0') return;
  const caps = await ffReady;
  const has = (f) => caps.filters.has(f);
  const hdr = ['-f', 'lavfi', '-i', 'testsrc2=s=640x360:d=0.2:r=25,format=yuv420p10le,setparams=color_trc=smpte2084:color_primaries=bt2020:colorspace=bt2020nc:range=tv'];
  const vk = has('libplacebo') ? await vulkanDevice() : null;
  gpuTm.vulkan = vk;
  const realVk = !!vk && !['software', 'cpu'].includes(vk.type);
  const t = (name, ok, args) => ok ? probeOk([...args, '-frames:v', '2']).then(r => { gpuTm[name] = r; }) : null;
  const enc = HW === 'nvenc' ? ['-c:v', 'h264_nvenc'] : HW === 'qsv' ? ['-c:v', 'h264_qsv'] : ['-c:v', 'h264_vaapi'];
  const post = HW === 'qsv' ? ',format=nv12' : '';
  const cuSrc = 'format=p010le,hwupload_cuda,scale_cuda=320:180:format=p010le';
  await Promise.all([
    t('placeboSw', realVk && HW !== 'vaapi', [...VK_DEV, ...hdr, '-vf', `hwupload,${plFilter()},hwdownload,format=yuv420p${post}`, ...enc]),
    t('openclSw', has('tonemap_opencl') && HW !== 'vaapi', [...OCL_DEV, ...hdr, '-vf', `format=p010le,hwupload,${oclFilter()},hwdownload,format=nv12`, ...enc]),
    t('cuda', HW === 'nvenc' && gpuPipe.cuda && has('tonemap_cuda'), ['-init_hw_device', 'cuda=cu', '-filter_hw_device', 'cu', ...hdr, '-vf', `format=p010le,hwupload,scale_cuda=320:180:format=p010le,${cudaTmFilter()}`, ...enc]),
    t('placeboCuda', HW === 'nvenc' && gpuPipe.cuda && realVk, [...VK_DEV, ...hdr, '-vf', `${cuSrc},hwdownload,format=p010le,hwupload,${plFilter()},hwdownload,format=yuv420p`, ...enc]),
    t('openclCuda', HW === 'nvenc' && gpuPipe.cuda && has('tonemap_opencl'), [...OCL_DEV, ...hdr, '-vf', `${cuSrc},hwdownload,format=p010le,hwupload,${oclFilter()},hwdownload,format=nv12`, ...enc]),
    t('placeboVaapi', HW === 'vaapi' && gpuPipe.vaapi && realVk && has('hwmap'), [...vaPlaceboDev(), ...hdr, '-vf',
      `format=p010,hwupload,scale_vaapi=w=320:h=180:format=p010,hwmap=derive_device=vulkan,${plFilter('nv12')},hwmap=derive_device=vaapi:reverse=1,format=vaapi`, ...enc])
  ]);
}

// ---------------- HEVC/AV1 vid omkodning ----------------
// Omkodning ger H.264 i MPEG-TS om inte klienten anger att den kan avkoda HEVC/AV1 i fMP4 (tc=hevc,av1) och en
// kodare finns: grafikkortets (hevc_nvenc/av1_nvenc/hevc_vaapi/av1_vaapi/hevc_qsv/av1_qsv) eller – bara om admin
// valt det (inställningen transcode_vcodec = cpu) – processorns libx265/libsvtav1. Samma bildkvalitet med lägre
// bithastighet (VC_FACTOR), vilket märks mest utanför hemmet. Varje kodare provkörs vid start med tvingade
// nyckelbilder och samma fMP4-delning som i omkodningen (SVT-AV1 i ffmpeg 5.1 struntar t.ex. i tvingade nyckelbilder).
export const VC_FACTOR = { h264: 1, hevc: 0.6, av1: 0.5 };
const VC_LABEL = { h264: 'H.264', hevc: 'HEVC', av1: 'AV1' };
const CPU_ENC = { h264: 'libx264', hevc: 'libx265', av1: 'libsvtav1' };
const ENC_PRE = { vaapi: () => ['-vaapi_device', VAAPI_DEV_PROBE], nvenc: () => [], qsv: () => [], none: () => [] };
const ENC_VF = { vaapi: ['-vf', 'format=nv12,hwupload'], nvenc: ['-vf', 'format=yuv420p'], qsv: ['-vf', 'format=nv12'], none: ['-vf', 'format=yuv420p'] };
/** Fungerande kodare per codec: hw = grafikkortets (HW-läget vid start), cpu = processorns. failed = misslyckades i en riktig körning. */
export const vEnc = { hw: { hevc: null, av1: null }, cpu: { hevc: null, av1: null }, failed: new Set() };
// fMP4 med segment-muxern: varje fil får ftyp+moov (identisk mellan körningar) och tfdt i absolut tid
// (frag_discont + avoid_negative_ts=disabled i den inre muxern – annars börjar varje fil om på 0). delay_moov: moov
// skrivs först när första paketen finns (kopierat E-AC-3 kräver det), use_editlist=0 håller moov lika i alla körningar. Servern skickar
// moov en gång som initsegment och resten (moof+mdat) som segment. Delningen styrs av -segment_times precis som i TS,
// så extra nyckelbilder från en kodare (scenbyten) aldrig ger extra segment.
const FMP4_SEG = ['-f', 'segment', '-segment_format', 'mp4', '-segment_format_options',
  'movflags=+frag_keyframe+empty_moov+delay_moov+default_base_moof+frag_discont+skip_trailer:use_editlist=0:avoid_negative_ts=disabled'];
// Grafikkortens kodare har egna GOP-längder (h264_nvenc 250 bilder ≈ 10,4 s vid 23,976 bilder/s) och scenbyten. Med de
// tvingade nyckelbilderna (forcedKeys) som IDR blir segmenten ändå rätt – men en drivrutin/ffmpeg som inte tar
// emot tvingade bilder gav då nyckelbilder (och därmed segmentgränser) bara var 250:e bild: segment-muxern väntade
// ~10 s på nästa fil. GOP_SEC delar alla segmentgränser (0, 2, 4, 6, 12 … – HEAD och SEG), så även kodarens egna
// nyckelbilder hamnar på gränserna. Därför får bara processorn (som alltid tar emot de tvingade) 1 s första segment (h1).
export const GOP_SEC = 2;
/** GOP-längd i bilder för källans bildfrekvens (okänd: 25) */
export const gopFrames = (fps) => Math.max(2, Math.round(GOP_SEC * (Number(fps) > 0 ? Number(fps) : 25)));
// SVT-AV1 håller inte taket strikt: i läget "CRF med tak" (-crf + -maxrate) styr den mot taket över flera bilder i
// stället för att följa en buffert (VBV) som x264/x265, och -bufsize/-rc_init_occupancy stoppar inte topparna. I
// testsamlingen (ffmpeg 7.1, SVT-AV1 2.x, 720p med taket 2000 kbit/s och BANDWIDTH 2392) låg AV1-segmenten upp till
// 1,29 × taket (ensamma 1 s-segment 2717–2779 kbit/s, 2 s-fönster 2639). Därför får SVT-AV1 ett lägre tak än det
// BANDWIDTH räknas från, så att BANDWIDTH förblir ett ärligt toppvärde. BANDWIDTH ändras inte: spelarnas val mellan
// stegen (ABR, startsteget efter mätningen) blir detsamma som förut. Grafikkortens AV1-kodare följer taket och berörs inte.
export const SVTAV1_CAP = 0.85;
const svtCap = (br) => Math.round(br * SVTAV1_CAP);
/** Kodarens argument. kind = nvenc/vaapi/qsv/none (processorn), br = bithastighetstak (kbit/s) eller null = kvalitetsstyrd.
 *  fps = källans bildfrekvens (GOP-längden för grafikkortets kodare). */
export function encArgs(kind, vc, br, big, fps = null) {
  const cap = br ? ['-maxrate', br + 'k', '-bufsize', br * 2 + 'k'] : [];
  const cbr = br ? ['-b:v', br + 'k', ...cap] : null;
  const nv = (cq) => br ? ['-rc', 'vbr', '-cq', String(cq + 3), '-b:v', Math.round(br * 0.6) + 'k', ...cap] : ['-cq', String(cq)];
  // Processorns HEVC/AV1: inga nyckelbilder utöver de tvingade. Grafikkortet: GOP = GOP_SEC (se ovan), inga scenbyten,
  // och de tvingade blir IDR (-forced-idr/-forced_idr; VA-API gör tvingade I-bilder till IDR själv)
  const keys = ['-g', '1000'];
  const hwKeys = ['-g', String(gopFrames(fps))];
  const tag = vc === 'hevc' ? ['-tag:v', 'hvc1'] : [];
  if (kind === 'nvenc') {
    if (vc === 'h264') return ['-c:v', 'h264_nvenc', '-preset', 'p4', '-forced-idr', '1', '-no-scenecut', '1', ...hwKeys, ...nv(22)];
    return ['-c:v', `${vc}_nvenc`, '-preset', 'p4', '-forced-idr', '1', '-no-scenecut', '1', ...hwKeys, ...nv(vc === 'av1' ? 30 : 24), ...tag];
  }
  if (kind === 'vaapi') {
    if (vc === 'h264') return ['-c:v', 'h264_vaapi', ...hwKeys, ...(cbr || ['-qp', '22'])];
    // av1_vaapi: qp är AV1:s qindex (0–255)
    return ['-c:v', `${vc}_vaapi`, ...hwKeys, ...(cbr || ['-qp', vc === 'av1' ? '120' : '24']), ...tag];
  }
  if (kind === 'qsv') {
    if (vc === 'h264') return ['-c:v', 'h264_qsv', '-forced_idr', '1', ...hwKeys, ...(cbr || ['-global_quality', '22'])];
    return ['-c:v', `${vc}_qsv`, ...(vc === 'hevc' ? ['-forced_idr', '1'] : []), ...hwKeys, ...(cbr || ['-global_quality', vc === 'av1' ? '28' : '24']), ...tag];
  }
  // Processorn: bufferten är bara halvfull när kodningen börjar (en halv sekund av taket). Annars (x264/x265 börjar
  // med 90 %) fick första segmentet – bara 1 s med processorn (h1) – med sig en stor del av bufferten utöver taket och
  // låg ~10 % över BANDWIDTH (x265, 480p: 1,09–1,11 × BANDWIDTH → 0,91). Gäller varje start, även efter spolning.
  const init = br ? ['-rc_init_occupancy', Math.round(br / 2) + 'k'] : [];
  // x265/SVT-AV1: bufferten lika stor som taket – med dubbel buffert låg första segmentet över BANDWIDTH
  const tight = (b) => b ? ['-maxrate', b + 'k', '-bufsize', b + 'k', '-rc_init_occupancy', Math.round(b / 2) + 'k'] : [];
  if (vc === 'hevc') return ['-c:v', 'libx265', '-preset', process.env.X265_PRESET || (big ? 'superfast' : 'veryfast'), ...(br ? ['-crf', '26', ...tight(br)] : ['-crf', '24']),
    '-profile:v', 'main', '-forced-idr', '1', '-x265-params', 'log-level=error:scenecut=0:open-gop=0:keyint=1000', ...tag];
  if (vc === 'av1') return ['-c:v', 'libsvtav1', '-preset', process.env.SVTAV1_PRESET || (big ? '12' : '10'), ...(br ? ['-crf', '35', ...tight(svtCap(br))] : ['-crf', '32']),
    ...keys, '-svtav1-params', 'scd=0'];
  return ['-c:v', 'libx264', '-preset', process.env.X264_PRESET || (big ? 'superfast' : 'veryfast'), ...(br ? ['-crf', '23', ...cap, ...init] : ['-crf', '21']), '-profile:v', 'high', '-sc_threshold', '0'];
}
/** Provkör en kodare: fMP4 med tvingade nyckelbilder vid 1 och 2 s ska bli exakt tre segment */
function probeEncoder(kind, vc) {
  const name = kind === 'none' ? CPU_ENC[vc] : `${vc}_${kind}`;
  if (!ffcaps.encoders.has(name)) return Promise.resolve(null);
  let dir;
  try { dir = fs.mkdtempSync(path.join(TRANSCODE, `encprobe-${name}-`)); } catch { return Promise.resolve(null); }
  const args = ['-hide_banner', '-loglevel', 'error', '-nostdin', ...ENC_PRE[kind](), '-f', 'lavfi', '-i', 'testsrc2=s=320x180:d=3:r=10',
    '-map', '0:v', ...ENC_VF[kind], ...encArgs(kind, vc, null, false), '-force_key_frames', '1,2', '-bf', '0', ...FMP4_SEG, '-segment_times', '1,2',
    '-segment_list', 'pipe:1', '-segment_list_type', 'csv', path.join(dir, 'p_%02d.m4s')];
  return new Promise(res => execFile('ffmpeg', args, { ...PROBE, timeout: 20000, env: { ...process.env, SVT_LOG: '1' } }, (e, out) => {
    fs.rmSync(dir, { recursive: true, force: true });
    res(!e && String(out).trim().split('\n').filter(Boolean).length === 3 ? name : null);
  }));
}
async function probeEncoders() {
  await ffReady;
  if (process.env.TRANSCODE_PROBE === '0') return; // tester som inte behöver HEVC/AV1 (sparar processortid)
  const all = [];
  for (const vc of ['hevc', 'av1']) {
    all.push(probeEncoder('none', vc).then(n => { vEnc.cpu[vc] = n; }));
    if (HW !== 'none') all.push(probeEncoder(HW, vc).then(n => { vEnc.hw[vc] = n; }));
  }
  await Promise.all(all);
}
/** Admins val: auto = HEVC/AV1 med grafikkortet, cpu = även med processorn (x265/SVT-AV1), h264 = alltid H.264 */
export const vcodecSetting = () => { const v = getSetting('transcode_vcodec', process.env.TRANSCODE_VCODEC || 'auto'); return ['auto', 'cpu', 'h264'].includes(v) ? v : 'auto'; };
/** Kodaren som används för codec vc just nu: { kind, name } eller null (finns inte, har misslyckats eller är inte tillåten) */
export function encoderFor(vc) {
  if (vc === 'h264') return { kind: HW, name: HW === 'none' ? 'libx264' : `h264_${HW}` };
  const set = vcodecSetting();
  if (set === 'h264') return null;
  const hw = HW !== 'none' && vEnc.hw[vc] && !vEnc.failed.has(vEnc.hw[vc]) ? vEnc.hw[vc] : null;
  if (hw) return { kind: HW, name: hw };
  const cpu = set === 'cpu' && vEnc.cpu[vc] && !vEnc.failed.has(vEnc.cpu[vc]) ? vEnc.cpu[vc] : null;
  return cpu ? { kind: 'none', name: cpu } : null;
}
/** Bästa codec som både klienten (tc) och servern klarar: AV1 före HEVC, grafikkortet före processorn */
export function pickVcodec(tc) {
  if (!tc?.size) return 'h264';
  const ok = ['av1', 'hevc'].filter(c => tc.has(c) && encoderFor(c));
  return ok.find(c => encoderFor(c).kind !== 'none') || ok[0] || 'h264';
}
/** Kan Dolby Vision profil 5 få rätt färger? (libplacebo på ett riktigt grafikkort) */
const dv5Ok = () => gpuTm.placeboCuda || gpuTm.placeboVaapi || gpuTm.placeboSw;
/** Sammanfattning för adminsidan och loggen */
export function transcodeInfo() {
  const tm = HW === 'nvenc' ? (gpuTm.cuda ? 'tonemap_cuda' : gpuTm.placeboCuda ? 'libplacebo' : gpuTm.openclCuda ? 'tonemap_opencl' : null)
    : HW === 'vaapi' ? (gpuTm.placeboVaapi ? 'libplacebo' : 'tonemap_vaapi') : (gpuTm.placeboSw ? 'libplacebo' : gpuTm.openclSw ? 'tonemap_opencl' : null);
  return { ffmpeg: ffcaps.version || null, setting: vcodecSetting(), hevc: encoderFor('hevc')?.name || null, av1: encoderFor('av1')?.name || null,
    hw: { ...vEnc.hw }, cpu: { ...vEnc.cpu }, failed: [...vEnc.failed], tonemap: tm || 'processor', dv5: !!dv5Ok(),
    vulkan: gpuTm.vulkan ? `${gpuTm.vulkan.name} (${gpuTm.vulkan.type})` : null };
}
// Snabbtest vid start: koda några bildrutor med den valda hårdvaran, sedan GPU-kedjan, tonmappningen och HEVC/AV1
const hwReady = new Promise(done => {
  if (HW === 'none') return done();
  const enc = hwTestArgs(HW);
  if (!enc) { disableHw(`okänt värde HWACCEL=${HW}`); return done(); }
  const t0 = Date.now();
  execFile('ffmpeg', ['-hide_banner', '-loglevel', 'error', ...enc, '-frames:v', '2', '-f', 'null', '-'], { ...PROBE, timeout: 20000 }, (e, _o, stderr) => {
    if (e) { disableHw(stderr || e.message); return done(); }
    // Testet kodar två bilder: tar det flera sekunder tar varje omkodning lika lång tid innan första segmentet kommer
    const ms = Date.now() - t0;
    hwStatus.startMs = ms;
    if (ms > SLOW_START * 1000) console.warn(`[hårdvara] ${HW}: testkodningen vid start tog ${(ms / 1000).toFixed(1)} s (normalt under 1 s) – varje omkodning får lika lång väntan innan första segmentet.`
      + (HW === 'nvenc' ? ' Slå på persistence mode på värden (nvidia-smi -pm 1).' : ''));
    if (process.env.GPU_FILTERS === '0') { console.log(`[hårdvara] ${HW} fungerar (filter på processorn: GPU_FILTERS=0)`); return done(); }
    probeGpuPipe().then(probeTonemap).catch(() => {}).then(() => {
      const tm = transcodeInfo().tonemap;
      console.log(`[hårdvara] ${HW} fungerar – skalning på ${gpuPipe.cuda || gpuPipe.vaapi ? 'grafikkortet' : 'processorn'}, HDR-tonmappning `
        + (tm !== 'processor' ? `på grafikkortet (${tm})` : HW === 'nvenc' && gpuPipe.cudaTm ? 'efter nedskalning på grafikkortet' : 'på processorn'));
      done();
    });
  });
});
/** Klar när alla sonderingar vid start är gjorda (tester väntar på den) */
export const transcodeReady = hwReady.then(probeEncoders).catch(() => {}).then(() => {
  if (process.env.TRANSCODE_PROBE === '0') return;
  const i = transcodeInfo();
  const list = (o) => Object.values(o).filter(Boolean).join(', ') || 'inga';
  console.log(`[omkodning] ffmpeg ${i.ffmpeg || '?'} – HEVC/AV1: grafikkortet ${HW === 'none' ? '–' : list(vEnc.hw)}, processorn ${list(vEnc.cpu)}${i.setting === 'cpu' ? ' (tillåten)' : ' (bara om admin väljer det)'}`);
  if (ffcaps.filters.size && !ffcaps.filters.has('zscale')) console.warn('[omkodning] ffmpeg saknar zscale (libzimg) – HDR tonmappas med en enklare kurva (lutrgb); färgerna kan avvika lite');
});
// Segment-muxerns -segment_times jämförs med olika tider beroende på ffmpeg-version: 5.1 (Debian/Docker-imagen)
// mot utdatans tid inklusive -output_ts_offset, 6.x mot tiden från körningens start. Fel tolkning efter spolning
// ger ett segment per nyckelbild i stället för rutnätet. Testas en gång vid start: offset 10, delning vid 2.
// Okänt läge (testet ännu inte klart eller misslyckat) behandlas som 6.x.
const segTimesAbs = { v: false };
execFile('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-nostdin', '-f', 'lavfi', '-i', 'testsrc=d=4:s=64x64:r=25',
  '-c:v', 'mpeg2video', '-g', '25', '-output_ts_offset', '10', '-f', 'segment', '-segment_format', 'mpegts', '-segment_times', '2',
  '-reset_timestamps', '0', '-segment_list', 'pipe:1', '-segment_list_type', 'csv', path.join(TRANSCODE, 'segprobe_%02d.ts')],
{ timeout: 20000 }, (e, out) => {
  for (const f of ['segprobe_00.ts', 'segprobe_01.ts', 'segprobe_02.ts', 'segprobe_03.ts']) fs.rmSync(path.join(TRANSCODE, f), { force: true });
  const end = Number(String(out || '').split('\n')[0]?.split(',')[2]);
  if (e || !Number.isFinite(end)) return console.warn('[hls] kunde inte testa segment-muxern:', e?.message || out);
  segTimesAbs.v = end < 11.5;
  if (segTimesAbs.v) console.log('[hls] ffmpeg tolkar segment_times som absolut tid');
});
// Delningstider för en körning som startar på (utdata)tiden base: relativa eller absoluta efter ffmpegs tolkning
const segTimes = (segs, n, base) => segs.slice(n + 1).map(x => Math.max(0.001, x.start - base - 0.005) + (segTimesAbs.v ? base : 0)).map(v => v.toFixed(3));
const VAAPI_DEV = process.env.VAAPI_DEVICE || '/dev/dri/renderD128';
// Avkodning på grafikkortet när omkodningen ändå görs där (4K-HEVC är tungt att avkoda med processorn).
// Utan -hwaccel_output_format hämtas bilderna tillbaka automatiskt, så alla mjukvarufilter fungerar som förut,
// och format som kortet inte klarar avkodas med processorn. HW_DECODE=0 stänger av.
const hwDecode = () => process.env.HW_DECODE === '0' ? []
  : HW === 'nvenc' ? ['-hwaccel', 'cuda'] : HW === 'vaapi' ? ['-hwaccel', 'vaapi', '-hwaccel_device', VAAPI_DEV] : [];

const TEXT_SUBS = new Set(['subrip', 'ass', 'ssa', 'mov_text', 'webvtt', 'text']);
const BITMAP_SUBS = new Set(['hdmv_pgs_subtitle', 'dvd_subtitle', 'dvb_subtitle', 'xsub']);
// Filändelse → containernamnet som klienterna anger i c= (parseCaps). Webbläsarna anger bara mp4,webm; den inbyggda
// spelaren (mpv i Windows-appen och på Pi-skärmen) spelar även AVI, MPEG-TS, MPEG-PS, WMV och FLV direkt.
const CONTAINER = { '.mp4': 'mp4', '.m4v': 'mp4', '.mov': 'mp4', '.webm': 'webm', '.mkv': 'mkv', '.avi': 'avi', '.ts': 'mpegts', '.m2ts': 'mpegts',
  '.mts': 'mpegts', '.mpg': 'mpeg', '.mpeg': 'mpeg', '.wmv': 'asf', '.flv': 'flv' };

export const QUALITIES = {
  orig: { h: null, br: null }, '2160': { h: 2160, br: 25000 }, '1080': { h: 1080, br: 8000 },
  '720': { h: 720, br: 4000 }, '480': { h: 480, br: 1500 }, '360': { h: 360, br: 800 }
};
/** Är q en kvalitet i QUALITIES? Bara egna nycklar – ?q=constructor eller __proto__ ska inte räknas som en kvalitet */
export const isQuality = (q) => typeof q === 'string' && Object.hasOwn(QUALITIES, q);

// Rättad språkmärkning (server/health.js, kopplas i app.js): fn(it) → { 'a1': 'swe', 'e3': 'eng', 'external:x.srt': 'swe' } | null.
// Läggs på spåren här, så att uppspelningen, förvalen och filtren ser den – filen ändras aldrig.
let langFix = () => null;
export function setLangFix(fn) { langFix = fn; }
const fixOf = (it) => { try { return it?.id != null ? langFix(it) : null; } catch { return null; } };
export const streamsOf = (it) => {
  let s; try { s = JSON.parse(it.streams || '[]'); } catch { return []; }
  const f = Array.isArray(s) && fixOf(it);
  if (f) for (const x of s) { const k = x.type === 'audio' ? 'a' + x.index : x.type === 'subtitle' ? 'e' + x.index : null; if (k && f[k]) x.lang = f[k]; }
  return s;
};
const videoOf = (it) => streamsOf(it).find(s => s.type === 'video');
const is10bit = (v) => /10|12/.test(v?.pix || '');

// ---------------- undertexter ----------------
// Mapplistningar cachas per mapp och läses om bara när mappens ändringstid ändras (ny/borttagen fil).
// Ändringstiden kontrolleras högst var 30:e sekund: en uppspelningsförfrågan frågar efter undertexterna
// många gånger, och varje diskåtkomst kan hänga i flera sekunder när en arraydisk vaknar. Saknad mapp
// (vanligast: inga nedladdade undertexter) cachas också. Ny extern .srt syns därför inom 30 s.
const dirCache = new Map();
const DIR_TTL = 30e3;
function listDir(dir) {
  const now = Date.now();
  const c = dirCache.get(dir);
  if (c && now - c.at < DIR_TTL) return c.files;
  let mtime;
  try { mtime = fs.statSync(dir).mtimeMs; } catch { mtime = null; } // mappen saknas
  if (c && c.mtime === mtime) { c.at = now; return c.files; }
  const files = mtime == null ? [] : fs.readdirSync(dir);
  dirCache.delete(dir);
  dirCache.set(dir, { mtime, files, at: now });
  if (dirCache.size > 2000) dirCache.delete(dirCache.keys().next().value);
  return files;
}
/** Glöm cachade mapplistningar för en titel (efter nedladdning eller borttagning av en undertext) */
export function forgetSubtitles(it) {
  dirCache.delete(path.dirname(it.path));
  dirCache.delete(path.join(SUBS_DIR, String(it.id)));
}
export function subtitlesOf(it) {
  const out = [];
  // Film i flera delar: de inbäddade spåren finns bara i en del – bara undertextfiler (stackSubs nedan)
  for (const s of isStack(it) ? [] : streamsOf(it)) {
    if (s.type !== 'subtitle') continue;
    const bitmap = BITMAP_SUBS.has(s.codec);
    if (!bitmap && !TEXT_SUBS.has(s.codec)) continue;
    out.push({
      // PGS (Blu-ray) visas som bilder i webbspelaren; övriga bildformat bränns in
      id: 'e' + s.index, lang: s.lang, forced: s.forced, hi: !!s.hi, ...(s.comment ? { comment: true } : {}), bitmap, pgs: s.codec === 'hdmv_pgs_subtitle', source: 'embedded',
      label: [s.title, s.lang].filter(Boolean).join(' · ') + (bitmap ? ' (bild)' : '') || `Spår ${s.index}`
    });
  }
  const fix = fixOf(it) || {};
  // Rad utan sökväg (filen saknas): inga externa undertexter bredvid filen, men nedladdade finns kvar
  if (it.path) try {
    const dir = path.dirname(it.path), base = path.basename(it.path, path.extname(it.path));
    listDir(dir).filter(f => f.startsWith(base) && /\.(srt|vtt|ass|ssa)$/i.test(f)).sort().forEach((f, i) => {
      const tag = f.slice(base.length).replace(/\.(srt|vtt|ass|ssa)$/i, '').replace(/^[._-]+/, '');
      out.push({ id: 'x' + i, file: path.join(dir, f), lang: fix['external:' + f] || tag.split(/[._-]/)[0] || null, label: (tag || 'Extern') + ' (fil)', forced: /forced/i.test(tag), bitmap: false, source: 'external',
        ...(isStack(it) ? stackSubs(it, f.slice(base.length), listDir) : {}) });
    });
  } catch {}
  try {
    const d = path.join(SUBS_DIR, String(it.id));
    listDir(d).filter(f => /\.(srt|vtt|ass)$/i.test(f)).sort().forEach((f, i) => {
      const lang = fix['downloaded:' + f] || f.split('.')[0];
      out.push({ id: 'd' + i, file: path.join(d, f), lang, label: `${f.split('.')[0]} (nedladdad)`, forced: false, bitmap: false, source: 'downloaded' });
    });
  } catch {}
  return out;
}

// Undertexter extraheras en gång per fil och cachas (inbäddade spår kräver att hela filen läses)
let subActive = 0; const subWait = [];
async function subSlot(fn) {
  // Platsen lämnas över direkt till nästa väntande (räknaren minskar inte emellan) – annars kan en ny
  // anropare ta den innan den väckta hinner köra, och då körs tre samtidigt
  if (subActive >= 2) await new Promise(r => subWait.push(r)); else subActive++;
  try { return await fn(); } finally { const next = subWait.shift(); if (next) next(); else subActive--; }
}
const subRunning = new Map();
const subKey = (it, sub) => `${it.id}-${it.mtime}-${sub.id}${sub.file ? '-' + (fs.statSync(sub.file).mtimeMs | 0) : ''}`;
const subCacheFile = (it, sub) => path.join(CACHE, 'subs', subKey(it, sub) + '.vtt');
// low: bakgrundsjobb (repliksökningen, sublines.js) – lägsta prioritet, tar ingen av de två platserna som
// uppspelningen använder, längre tidsgräns och fel i stället för en avkortad undertext
function extractVtt(it, sub, { low = false } = {}) {
  // Film i flera delar: del 1:s undertextfil följd av de andra delarnas, förskjutna till där delen börjar
  if (sub.join) return Promise.all(sub.join.map(j => extractVtt({ id: j.id, mtime: j.mtime }, { id: sub.id, file: j.file }, { low })))
    .then(vtts => joinVtt(vtts, sub.join.map(j => j.start)));
  const key = subKey(it, sub);
  const file = subCacheFile(it, sub);
  if (fs.existsSync(file)) return fs.promises.readFile(file, 'utf8');
  if (subRunning.has(key)) return subRunning.get(key);
  const work = () => new Promise((ok, no) => {
    const args = ['-hide_banner', '-loglevel', 'error', '-nostdin', ...SAFE_IN];
    if (sub.file) {
      const fmt = { '.srt': 'srt', '.ass': 'ass', '.ssa': 'ass', '.vtt': 'webvtt' }[path.extname(sub.file).toLowerCase()];
      args.push('-sub_charenc', guessCharenc(sub.file), ...(fmt ? ['-f', fmt] : []), '-i', sub.file, '-map', '0:s:0');
    } else args.push('-i', it.path, '-map', '0:' + sub.id.slice(1));
    args.push('-f', 'webvtt', 'pipe:1');
    const p = spawn('ffmpeg', args, { stdio: ['ignore', 'pipe', 'ignore'] });
    if (low) lowPriority(p);
    const chunks = []; let size = 0;
    p.stdout.on('data', c => { size += c.length; if (size > 20 << 20) p.kill('SIGKILL'); else chunks.push(c); });
    const timer = setTimeout(() => p.kill('SIGKILL'), (low ? 60 : 10) * 60e3);
    p.on('error', (e) => { clearTimeout(timer); no(new Error('Kunde inte starta ffmpeg: ' + e.message)); });
    p.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0 && (low || !chunks.length)) return no(new Error('Kunde inte läsa undertexten'));
      const vtt = Buffer.concat(chunks).toString('utf8');
      // Avbruten eller misslyckad körning: skicka det som finns men cacha inte en avkortad fil
      if (code === 0) try { fs.mkdirSync(path.dirname(file), { recursive: true }); writeAtomic(file, vtt); } catch {}
      ok(vtt);
    });
  });
  const pr = (low ? work() : subSlot(work)).finally(() => subRunning.delete(key));
  subRunning.set(key, pr);
  return pr;
}
// Inbäddad textundertext som läses där tittaren är (webbspelaren frågar igen tills allt är läst – se subreader.js)
const liveSubs = new Map();
const vttTime = (t) => { t = Math.max(0, t); const h = Math.floor(t / 3600), m = Math.floor(t % 3600 / 60), s = t % 60; return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${s.toFixed(3).padStart(6, '0')}`; };
const cuesToVtt = (cues) => 'WEBVTT\n\n' + cues.map(c => `${vttTime(c.s)} --> ${vttTime(c.e)}${c.settings ? ' ' + c.settings : ''}\n${c.text}`).join('\n\n') + '\n';
function liveVtt(it, sub, t) {
  const key = subKey(it, sub);
  let j = liveSubs.get(key);
  if (!j) {
    j = { cues: [], done: false, error: null, last: Date.now() };
    const forget = (ms) => setTimeout(() => { if (liveSubs.get(key) === j) liveSubs.delete(key); }, ms).unref();
    j.reader = new SubReader({
      file: it.path, stream: +sub.id.slice(1), format: 'webvtt', duration: it.duration || 0, title: it.title,
      parser: () => vttParser((c) => {
        // Sorterat på starttid; två läsningar som överlappar ger samma cue två gånger
        let lo = 0, hi = j.cues.length;
        while (lo < hi) { const m = (lo + hi) >> 1; if (j.cues[m].s < c.s) lo = m + 1; else hi = m; }
        for (let k = lo; k < j.cues.length && j.cues[k].s === c.s; k++) if (j.cues[k].text === c.text) return;
        j.cues.splice(lo, 0, c);
      }),
      onComplete: () => {
        j.done = true;
        try { fs.mkdirSync(path.join(CACHE, 'subs'), { recursive: true }); writeAtomic(subCacheFile(it, sub), cuesToVtt(j.cues)); } catch {}
        forget(120e3);
      },
      onError: (msg) => { j.done = true; j.error = msg || 'Kunde inte läsa undertexten'; console.warn('[undertext]', it.path, j.error); forget(30 * 60e3); }
    });
    liveSubs.set(key, j);
  }
  j.last = Date.now();
  j.reader.want(t);
  return j;
}
// Läsningar som ingen frågat efter på 30 min och som inte blivit klara tas bort (läsaren stoppar ffmpeg
// efter två minuter utan frågor, men cues och läsarens timer låg annars kvar i minnet för alltid)
export function sweepLiveSubs(now = Date.now()) {
  for (const [k, j] of liveSubs) if (!j.done && now - j.last > 30 * 60e3) { j.reader.close(); j.done = true; liveSubs.delete(k); }
}
setInterval(sweepLiveSubs, 60e3).unref();
/** Undertexten som WebVTT (extraheras och cachas en gång per fil) – används av den automatiska synken (subsync.js) och
 *  repliksökningen (sublines.js, { low: true }) */
export const subtitleVtt = (it, sub, opts) => extractVtt(it, sub, opts);
// t' = t · ratio + offset (ratio ≠ 1 när undertexten är gjord för en annan bildfrekvens, se subsync.js)
export function shiftVtt(vtt, offset, ratio = 1) {
  if (!offset && ratio === 1) return vtt;
  const fmt = (t) => { t = Math.max(0, t); const h = Math.floor(t / 3600), m = Math.floor(t % 3600 / 60), s = t % 60; return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${s.toFixed(3).padStart(6, '0')}`; };
  const parse = (x) => x.split(':').reduce((a, v) => a * 60 + parseFloat(v), 0);
  return vtt.replace(/((?:\d+:)?\d{2}:\d{2}\.\d{3}) --> ((?:\d+:)?\d{2}:\d{2}\.\d{3})/g, (_, a, b) => `${fmt(parse(a) * ratio + offset)} --> ${fmt(parse(b) * ratio + offset)}`);
}

// syncFor(sub) = sparad justering för undertextfilen ({ offset, ratio } eller null, subsync.adjustment) – klientens offset= läggs till efteråt.
// mask(vtt, sub) = familjefiltret (svordomar → ***, familyfilter.maskVtt) eller null
export async function serveSubtitle(req, res, it, sid, query, syncFor = null, mask = null) {
  const sub = subtitlesOf(it).find(s => s.id === sid);
  if (!sub || sub.bitmap) return fail(res, 404, 'Undertext saknas');
  const sync = syncFor ? syncFor(sub) : null, ratio = sync?.ratio || 1;
  const offset = Math.max(-600, Math.min(600, parseFloat(query.get('offset') || '0') || 0)) + (sync?.offset || 0);
  let vtt;
  // Webbspelaren (live=1): ett inbäddat spår som inte lästs än läses där tittaren är (pos) och skickas i
  // omgångar – annars syns inget förrän hela filen lästs, vilket tar minuter för en stor film
  if (query.get('live') === '1' && !sub.file && !fs.existsSync(subCacheFile(it, sub))) {
    const pos = Math.max(0, +query.get('pos') || 0);
    const j = liveVtt(it, sub, pos);
    // Vänta en kort stund tills läsningen nått tittaren (oftast under en sekund) så att första svaret har text
    for (let k = 0; k < 25 && !j.done && !j.reader.covers(pos + 15) && !req.destroyed; k++) await new Promise(r => setTimeout(r, 100));
    if (j.error && !j.cues.length) return fail(res, 500, 'Kunde inte läsa undertexten');
    const out = shiftVtt(cuesToVtt(j.cues), offset, ratio);
    return send(res, 200, mask ? mask(out, sub) : out, { 'Content-Type': 'text/vtt; charset=utf-8', 'Cache-Control': 'no-store', 'X-Undertext-Klar': j.done ? '1' : '0' });
  }
  try { vtt = shiftVtt(await extractVtt(it, sub), offset, ratio); } catch (e) { return fail(res, 500, e.message); }
  if (mask) vtt = mask(vtt, sub);
  // Apple kräver tidsmappning mot MPEG-TS för undertexter i HLS
  if (query.get('hls') === '1') vtt = vtt.replace(/^WEBVTT[^\n]*\n/, 'WEBVTT\nX-TIMESTAMP-MAP=MPEGTS:0,LOCAL:00:00:00.000\n');
  send(res, 200, vtt, { 'Content-Type': 'text/vtt; charset=utf-8', 'Cache-Control': 'private, max-age=600', 'X-Undertext-Klar': '1' });
}
// Äldre svenska .srt-filer är ofta Windows-1252 – kolla om innehållet är giltig UTF-8
function guessCharenc(file) {
  try {
    // Läs bara början av filen (räcker för att avgöra teckenkodningen)
    const b = Buffer.alloc(65536), fd = fs.openSync(file, 'r');
    let n; try { n = fs.readSync(fd, b, 0, b.length, 0); } finally { fs.closeSync(fd); }
    let sub = b.subarray(0, n);
    // Klipp inte mitt i ett flerbytestecken
    if (n === b.length) { let k = n; while (k > n - 4 && (sub[k - 1] & 0xc0) === 0x80) k--; if (k > 0 && sub[k - 1] >= 0xc0) k--; sub = sub.subarray(0, k); }
    new TextDecoder('utf-8', { fatal: true }).decode(sub);
    return 'UTF-8';
  } catch { return 'CP1252'; }
}

// Filen till en film eller ett avsnitt finns inte (längre): raden saknar sökväg, eller filen är borttagen från disken
// men raden finns kvar till nästa skanning (http/context.js fileGone, routes/playback.js)
export const FILE_GONE = 'Filen finns inte längre – kör en ny skanning av biblioteket';
// ffmpeg dog direkt flera gånger: oftast en trasig fil, men filen kan också ha tagits bort mitt i uppspelningen
const ffmpegFailed = (res, it) => it.path && fs.existsSync(it.path) ? fail(res, 500, 'ffmpeg misslyckades – se serverloggen') : fail(res, 404, FILE_GONE);

// ---------------- direktuppspelning ----------------
// Snabbstart (server/prestart.js, kopplas in av app.js): direct serverar början/slutet ur startcachen medan
// disken vaknar, input ger ffmpeg en sammansatt indata (cachen + originalfilen) vid start från början
export const fastStart = { direct: null, input: null, seekable: null };
// through: funktion som ger en Transform för takten (profiler med skärmtid, server/pace.js), annars null
export function serveDirect(req, res, it, through = null) {
  const type = MIME[path.extname(it.path).toLowerCase()] || 'application/octet-stream';
  if (fastStart.direct?.(req, res, it, type, through)) return;
  let st; try { st = fs.statSync(it.path); } catch { return fail(res, 404, FILE_GONE); }
  streamFile(req, res, it.path, st.size, { 'Content-Type': type, 'Cache-Control': 'no-store' }, { through });
}

export function serveDownload(req, res, it) {
  let st; try { st = fs.statSync(it.path); } catch { return fail(res, 404, FILE_GONE); }
  streamFile(req, res, it.path, st.size, { 'Content-Type': 'application/octet-stream',
    'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(path.basename(it.path))}` }, { ranges: false });
}

// ---------------- nyckelbilder (för remux) ----------------
// Liten LRU-cache i minnet (nyckelbildslistor kan vara stora); resten läses från disk vid behov
const kfMem = new Map();
const KF_MAX = 64;
function kfRemember(id, mtime, kf) {
  kfMem.delete(id);
  kfMem.set(id, { mtime, kf });
  if (kfMem.size > KF_MAX) kfMem.delete(kfMem.keys().next().value);
}
const kfFile = (it) => path.join(CACHE, 'keyframes', `${it.id}-${it.mtime}.json`);
export function keyframesReady(it) {
  const m = kfMem.get(it.id);
  if (m && m.mtime === it.mtime) { kfMem.delete(it.id); kfMem.set(it.id, m); return m.kf; }
  try {
    const kf = JSON.parse(fs.readFileSync(kfFile(it), 'utf8'));
    kfRemember(it.id, it.mtime, kf);
    return kf;
  } catch { return null; }
}
/** Finns nyckelbilderna redan indexerade? (utan att läsa in dem) */
export const keyframesCached = (it) => kfMem.get(it.id)?.mtime === it.mtime || fs.existsSync(kfFile(it));
export const kfCacheSize = () => kfMem.size;
// Är listan komplett (varje nyckelbild)? H.264 i fMP4 (Apple-appen, decide) delar på varje nyckelbild som HEVC och kräver
// det; TS klarar ett urval. Antecknas bredvid listan (<id>-<mtime>.full: 1/0). HEVC sparas bara komplett. Listor från
// före 1.7.7 saknar anteckningen: de kontrolleras med stickprov i bakgrunden, en i taget (till dess TS som förut).
const kfFullFile = (it) => path.join(CACHE, 'keyframes', `${it.id}-${it.mtime}.full`);
const kfFullMem = new Map();
let kfFullBusy = false;
/** true = komplett, false = ett urval, null = okänt än (kontrolleras i bakgrunden) */
export function keyframesFull(it) {
  if (it.vcodec === 'hevc' || videoOf(it)?.codec === 'hevc') return keyframesReady(it) ? true : null;
  const m = kfFullMem.get(it.id);
  if (m && m.mtime === it.mtime) return m.v;
  let v = null;
  try { const t = fs.readFileSync(kfFullFile(it), 'utf8').trim(); v = t === '1' ? true : t === '0' ? false : null; } catch {}
  if (v != null) { if (kfFullMem.size > 5000) kfFullMem.clear(); kfFullMem.set(it.id, { mtime: it.mtime, v }); return v; }
  const kf = keyframesReady(it);
  if (kf && !kfFullBusy && it.path) {
    kfFullBusy = true;
    kfVerify(it.path, kf, it.duration).then((ok) => {
      if (ok == null || !keyframesReady(it)) return;
      writeAtomic(kfFullFile(it), ok ? '1' : '0');
      kfFullMem.set(it.id, { mtime: it.mtime, v: ok });
    }).catch(() => {}).finally(() => { kfFullBusy = false; });
  }
  return null;
}
const kfRunning = new Map();
const kfQueued = new Map(); // id → väntande plats i kön (bakgrundsanalys)
// Platser för indexering: bakgrundsanalysen högst två, den som tryckt på Spela upp till tre.
// kfWait: [{ go, priority }] – prioriterade först. En plats som frigörs lämnas direkt över till första
// väntande som ryms i sin egen gräns (en bakgrundsväntare får aldrig en prioriterad plats).
let kfActive = 0; const kfWait = [];
const kfFits = (priority) => kfActive < (priority ? 3 : 2);
function kfAcquire(id, priority) {
  if (kfFits(priority)) { kfActive++; return null; }
  return new Promise(go => {
    const w = { go, priority };
    if (priority) kfWait.unshift(w); else { kfWait.push(w); kfQueued.set(id, w); }
  });
}
function kfWake() {
  for (let i = 0; i < kfWait.length; i++) {
    const w = kfWait[i];
    if (!kfFits(w.priority)) continue;
    kfWait.splice(i, 1);
    kfActive++; // räknas redan här så att ingen ny anropare hinner ta platsen innan den väckta kör
    w.go();
    return;
  }
}
function kfRelease() { kfActive--; kfWake(); }
export function computeKeyframes(it, { priority = false } = {}) {
  if (!['h264', 'hevc'].includes(it.vcodec)) return Promise.resolve(null); // remux: H.264 (TS) och HEVC (fMP4)
  if (keyframesReady(it)) return Promise.resolve(keyframesReady(it));
  if (kfRunning.has(it.id)) {
    // Bakgrundsanalysen har redan köat filen – den som tryckt på Spela ska inte vänta på kön
    const w = kfQueued.get(it.id);
    if (priority && w) {
      kfQueued.delete(it.id);
      const i = kfWait.indexOf(w);
      if (i >= 0) { kfWait.splice(i, 1); w.priority = true; kfWait.unshift(w); kfWake(); }
    }
    return kfRunning.get(it.id);
  }
  const p = (async () => {
    // Bakgrundsanalysen använder högst två samtidigt; den som just tryckt på Spela får en egen plats direkt
    await kfAcquire(it.id, priority);
    kfQueued.delete(it.id);
    try {
      // Snabba vägen: filens eget index (MKV Cues / MP4 moov) – sekunder i stället för att läsa hela filen.
      // fMP4-remux (HEVC) delar på varje nyckelbild och kräver en komplett lista; TS (H.264) klarar ett urval.
      const fast = await fastKeyframes(it.path, it.duration, { low: !priority });
      let kf = fast && (fast.complete || it.vcodec === 'h264') ? fast.kf : null;
      // Komplett lista: hela filen lästes, eller filens index hade varje nyckelbild i stickproven (kfFull)
      const full = !kf || fast.complete;
      if (!kf) {
        const t0 = Date.now();
        const jb = jobs.track('keyframes', `Indexerar nyckelbilder: ${it.title || path.basename(it.path)}`, { detail: 'läser hela filen' });
        let stdout;
        try {
          // Hela filen läses: i bakgrunden med lägsta prioritet för processor och disk (strömmar går före)
          const pr = pexec('ffprobe', ['-v', 'error', ...SAFE_IN, '-select_streams', 'v:0', '-show_entries', 'packet=pts_time,flags',
            '-of', 'csv=p=0', it.path], { maxBuffer: 256 << 20, timeout: 30 * 60000 });
          if (!priority) lowPriority(pr.child);
          ({ stdout } = await pr);
        } finally { jb.end(); }
        kf = [];
        for (const line of stdout.split('\n')) {
          const [t, flags] = line.split(',');
          if (flags && flags[0] === 'K') { const x = parseFloat(t); if (!isNaN(x)) kf.push(x); }
        }
        kf.sort((a, b) => a - b);
        // Diagnos: när någon väntar (Spela) syns det varför starten tog tid
        if (priority) console.log(`[nyckelbilder] ${path.basename(it.path)}: ${fast ? 'filens index var ofullständigt' : 'filens index gick inte att använda'} – hela filen lästes på ${((Date.now() - t0) / 1000).toFixed(0)} s`);
      }
      for (const f of fs.readdirSync(path.join(CACHE, 'keyframes'))) if (f.startsWith(it.id + '-')) fs.rmSync(path.join(CACHE, 'keyframes', f), { force: true });
      writeAtomic(kfFile(it), JSON.stringify(kf)); // en halv fil skulle räknas som indexerad men aldrig gå att läsa
      writeAtomic(kfFullFile(it), full ? '1' : '0');
      kfRemember(it.id, it.mtime, kf);
      kfFullMem.set(it.id, { mtime: it.mtime, v: full });
      // Öppen GOP: provas i en egen kö efteråt – den som väntar på Spela väntar inte på proven
      probeGop(it).catch(() => {});
      return kf;
    } catch (e) { console.warn('[keyframes]', it.path, e.message); return null; }
    finally { kfRunning.delete(it.id); kfRelease(); }
  })();
  kfRunning.set(it.id, p);
  return p;
}
// ---------------- öppen GOP (TS-remux i webbläsare med hls.js) ----------------
// opengop.js provar några nyckelbilder en gång per fil (efter indexeringen, eller när en webbspelare rapporterat ett
// avkodningsfel). Svaret sparas bredvid nyckelbilderna (<id>-<mtime>.gop) och tas bort med dem när filen ändras.
// decide() omkodar 'tc' vid Fortsätt titta för klienter med mse=1 (webbspelaren med hls.js), och både 'tc' och 'ra'
// för Apples AVPlayer (nhls=1 eller avp=1: iPhone-, iPad- och Apple TV-appen, Safari; inte exo=1, Expo på Android) –
// övriga appar och Chromecast påverkas inte. Spolning i remuxen: spelaren byter till omkodning (gop i svaret).
const gopFile = (it) => path.join(CACHE, 'keyframes', `${it.id}-${it.mtime}.gop`);
const gopMem = new Map();
const gopRemember = (it, v) => { if (gopMem.size > 5000) gopMem.clear(); gopMem.set(it.id, { mtime: it.mtime, v }); };
/** 'closed' | 'ra' | 'tc' | null (inte provad än) */
export function gopOf(it) {
  const m = gopMem.get(it.id);
  if (m && m.mtime === it.mtime) return m.v;
  let v = null;
  try { v = fs.readFileSync(gopFile(it), 'utf8').trim(); } catch {}
  if (!opengop.GOP_KINDS.includes(v)) v = null;
  gopRemember(it, v);
  return v;
}
// En prövning i taget (korta ffmpeg-körningar med lägsta prioritet); samma fil köas bara en gång
const gopQueue = [], gopQueued = new Map();
let gopBusy = false;
/**
 * Prova filens GOP (bara H.264 i 8 bitar – det som TS-remuxas). at = positionen där en webbspelare inte kunde avkoda:
 * då provas bara nyckelbilderna runt den, och bara 'tc' sparas (en rapport kan inte friskförklara en fil).
 * → svaret, eller null om inget provades.
 */
export function probeGop(it, { at = null } = {}) {
  // Bakgrundsanalysen skickar bara id, sökväg, mtime, vcodec och längd (ingen spårlista)
  const v = it.streams ? videoOf(it) : null;
  if ((v?.codec || it.vcodec) !== 'h264' || is10bit(v)) return Promise.resolve(null);
  if (at == null && gopOf(it) != null) return Promise.resolve(gopOf(it));
  if (at != null && gopOf(it) === 'tc') return Promise.resolve('tc');
  const key = at == null ? `${it.id}` : `${it.id}@${Math.round(at)}`;
  if (gopQueued.has(key)) return gopQueued.get(key);
  if (gopQueue.length >= 200) return Promise.resolve(null); // en kö som växer utan gräns (rapporter i mängd) – nästa uppspelning provar igen
  const p = new Promise((ok) => gopQueue.push({ it, at, ok }));
  gopQueued.set(key, p);
  p.finally(() => gopQueued.delete(key));
  gopNext();
  return p;
}
async function gopNext() {
  if (gopBusy || !gopQueue.length) return;
  gopBusy = true;
  const { it, at, ok } = gopQueue.shift();
  let r = null;
  try {
    const kf = keyframesReady(it);
    if (kf && (at != null || gopOf(it) == null)) {
      r = await opengop.classify(it.path, kf, it.duration, { at });
      if (r && (at == null || r === 'tc') && keyframesReady(it)) {
        writeAtomic(gopFile(it), r);
        gopRemember(it, r);
        if (r === 'tc') console.log(`[uppspelning] ${path.basename(it.path)}: öppen GOP som webbläsare och Apples spelare inte kan börja mitt i – Fortsätt titta omkodas${at != null ? ` (rapporterat vid ${Math.round(at)} s)` : ''}`);
      }
    }
  } catch (e) { console.warn('[öppen GOP]', it.path, e.message); }
  finally { gopBusy = false; ok(r); gopNext(); }
}

// Segmentgränser: första nyckelbild ≥ föregående gräns + SEG
// ts (H.264): egna gränser ≈ SEG s via segment-muxern. fmp4 (HEVC): ett segment per GOP – ffmpegs
// HLS-muxer med mycket kort hls_time delar på varje nyckelbild, vilket blir deterministiskt vid omstart.
// Korta segment där uppspelningen börjar (HEAD_GAP s i stället för SEG s): första bilden kan visas när ETT segment är
// klart, och tiden dit går åt till att läsa och – när ljudet konverteras till AAC – koda segmentets ljud (~30 ms per
// sekund ljud: 8 s segment ≈ 0,35 s, 2 s ≈ 0,1 s). Från början alltid; mitt i filen (hs = sekunden där uppspelningen
// börjar, ur adressen) i fönstret från nyckelbilden före hs. Samma hs ger alltid samma lista.
const HEAD_GAP = 1.5;
function remuxBounds(it, fmt = 'ts', hs = 0) {
  const kf = keyframesReady(it);
  if (!kf || kf.length < 2) return null;
  if (fmt === 'fmp4') return [0, ...kf.filter(t => t > 0.05 && t < it.duration - 0.5)];
  // Fönstret mitt i filen börjar på sista nyckelbilden ≤ hs (binärsökning)
  let w = -1;
  if (hs > SEG) { let lo = 0, hi = kf.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (kf[m] <= hs) lo = m; else hi = m - 1; } if (kf[lo] <= hs) w = kf[lo]; }
  const short = (t) => t < SEG || (w >= 0 && t >= w && t < w + SEG);
  const b = [0];
  let last = 0;
  for (const t of kf) {
    if (t >= it.duration - 0.5) break;
    if (t >= last + (short(t) ? HEAD_GAP : SEG) - 0.001) { b.push(t); last = t; }
  }
  return b;
}

// ---------------- uppspelningsbeslut ----------------
// Klienten anger vad den klarar; servern väljer direkt / remux / omkodning.
export function parseCaps(q, ua = '') {
  const list = (k, def) => new Set((q.get(k) || def).split(',').map(s => s.trim().toLowerCase()).filter(Boolean));
  return {
    containers: list('c', 'mp4,webm'), vcodecs: list('v', 'h264,vp8,vp9'), acodecs: list('a', 'aac,mp3,opus,vorbis,flac'),
    hdr: q.get('hdr') === '1', dv: q.get('dv') === '1',
    // sdralt=0: appen vet att skärmen visar HDR just nu – ingen omkodad SDR-variant bredvid HDR-remuxen (se decide)
    noSdrAlt: q.get('sdralt') === '0', q: isQuality(q.get('q')) ? q.get('q') : 'orig',
    audio: /^\d{1,3}$/.test(q.get('audio') || '') ? String(parseInt(q.get('audio'))) : '', sub: String(q.get('sub') || '').slice(0, 10),
    hlsSubs: q.get('hlssubs') === '1', force: q.get('force') || '',
    // Webbspelaren med hls.js och Media Source (Chrome, Edge, Firefox): filer med öppen GOP som inte går att börja
    // avkoda mitt i omkodas direkt (gopOf). Apparna, Safari och Chromecast skickar det inte.
    mse: q.get('mse') === '1',
    // Sekunden där uppspelningen börjar (Fortsätt titta) – avgör om en fil med öppen GOP kan remuxas (decide)
    start: Math.max(0, Math.min(1e6, parseFloat(q.get('start')) || 0)),
    // Spelaren använder webbläsarens egen HLS (Safari på iPhone/iPad/Mac) i stället för hls.js
    nativeHls: q.get('nhls') === '1',
    // Apples AVPlayer (Apple TV-appen; iPhone/iPad-appen och Safari skickar nhls=1, som räknas likadant) – se decide
    avPlayer: q.get('avp') === '1',
    // ExoPlayer (Expo-appen på Android): skickar nhls=1 för EXT-X-START men är inte AVPlayer – klarar öppen GOP i
    // TS-remux (nyckelbilden har random_access_indicator, som ExoPlayer börjar avkoda på), se decide
    exo: q.get('exo') === '1',
    // Tittarkomfort: nattläge (jämnare ljudnivå) och tydligare dialog – ljudet omkodas med filter
    night: q.get('night') === '1', dialog: q.get('dialog') === '1',
    // Klienten väljer ljudspår själv i direktuppspelad fil (Google TV-appen) – ett annat spår än standardspåret
    // kräver då ingen remux, och ljudet (DTS, TrueHD, Atmos) går orört till förstärkaren
    localAudio: q.get('atrack') === '1',
    // HDR-typer som skärmen visar (hdr10,hlg,dovi,hdr10plus). Saknas = alla (hdr=1 räcker som förut)
    hdrTypes: q.get('hdrt') ? list('hdrt', '') : null,
    // Codecs som klienten kan avkoda i HLS med fMP4 vid omkodning (tillägg; utan = H.264 som förut)
    tc: new Set([...list('tc', '')].filter(c => c === 'hevc' || c === 'av1')),
    // Högsta höjd per videoformat som enheten avkodar (Raspberry Pi 4: H.264 i hårdvara bara till 1080p, HEVC till 4K):
    // vmax=h264:1080,av1:1080. Saknas = ingen gräns.
    vmax: parseVmax(q.get('vmax')),
    // h10=1: klienten avkodar H.264 i 10 bitar (Hi10P) – mpv i Windows-appen. Webbläsare och de flesta hårdvaruavkodare kan inte.
    h264hi10: q.get('h10') === '1',
    // fmp4=1: Apple-appen (1.7.7 och senare) spelar H.264-remux i fMP4 – Dolby följer då med orört även på iPhone/iPad,
    // och filer med öppen GOP behöver inte kodas om vid Fortsätt titta (decide). Utan: TS som förut.
    fmp4: q.get('fmp4') === '1',
    // bsub=1: klienten ritar bildundertexter (PGS) själv ovanpå bilden (Apple-appen 1.7.9 och senare, /api/stream/:id/pgs).
    // En vald PGS-undertext (sub=) bränns då inte in – 4K HDR remuxas som utan undertext. Utan: inbränning som förut.
    bsub: q.get('bsub') === '1'
  };
}
/** "h264:1080,av1:1080" → Map { h264 → 1080, av1 → 1080 } (felaktiga delar hoppas över) */
export function parseVmax(s) {
  const m = new Map();
  for (const part of String(s || '').split(',').slice(0, 20)) {
    const r = /^([a-z0-9_]{2,20}):(\d{3,4})$/.exec(part.trim().toLowerCase());
    if (r) m.set(r[1], +r[2]);
  }
  return m;
}
/** Är bilden högre än enhetens gräns för formatet? Bredden räknas också (2,39:1-film i 4K är 3840×1608). */
export function overVmax(v, vmax) {
  const lim = v && vmax?.get(v.codec);
  if (!lim) return false;
  const h = Math.max(+v.height || 0, Math.round((+v.width || 0) * 9 / 16));
  return h > lim * 1.05;
}
// Kan skärmen visa källans HDR? Dolby Vision med HDR10-baslager räcker med HDR10 (profil 5 kräver dv=1, se decide)
function hdrShown(hdr, o) {
  if (!o.hdr) return false;
  if (!o.hdrTypes) return true;
  if (hdr === 'dovi') return o.hdrTypes.has('dovi') || o.hdrTypes.has('hdr10');
  return o.hdrTypes.has(hdr);
}

export function decide(it, o) {
  // Film i flera delar (stacks.js): delarna läses i följd och kodas om – en fil åt gången kan inte skickas direkt
  if (isStack(it) && o.force !== 'transcode') o = { ...o, force: 'transcode', forceWhy: 'parts' };
  const s = streamsOf(it), v = s.find(x => x.type === 'video');
  const audios = s.filter(x => x.type === 'audio');
  const defAudio = audios.find(a => a.default) || audios[0];
  const aSel = o.audio ? audios.find(a => String(a.index) === o.audio) || defAudio : defAudio;
  const sub = o.sub ? subtitlesOf(it).find(x => x.id === o.sub) : null;
  const burn = sub?.bitmap && !(o.bsub && sub.pgs) ? sub.id : '';
  const Q = QUALITIES[o.q];
  const srcKbps = it.size && it.duration ? it.size * 8 / it.duration / 1000 : 0;
  // Sänk även om bithastigheten är för hög för vald kvalitet (t.ex. 4K-remux utanför hemmet) – utom när klienten
  // buffrar själv och den uppmätta bandbredden rymmer filen (o.bwFits, routes/playback.js)
  const scaleH = !!(Q.h && v?.height && v.height > Q.h);
  const scale = !!(Q.h && (scaleH || (Q.br && srcKbps > Q.br * 1.3 && !o.bwFits)));
  let tonemap = !!(it.hdr && !hdrShown(it.hdr, o));
  const ext = CONTAINER[path.extname(it.path).toLowerCase()];
  const reasons = [];
  if (burn) reasons.push(reason('burn'));
  // Högre upplösning än vald kvalitet: bilden blir mindre. Samma upplösning men för hög bithastighet: bara bithastigheten.
  if (scale) reasons.push(reason(scaleH ? 'scale' : 'bitrate', { q: o.q }));
  if (tonemap) reasons.push(reason('tonemap', { hdr: it.hdr.toUpperCase() }));
  // Dolby Vision profil 5 saknar HDR10-baslager – kräver en enhet med Dolby Vision
  const dv5 = v?.dovi && v?.dvProfile === 5;
  const big = overVmax(v, o.vmax);
  const hi10 = v?.codec === 'h264' && is10bit(v) && !o.h264hi10; // H.264 i 10 bitar som klienten inte avkodar
  const vOk = v && o.vcodecs.has(v.codec) && !hi10 && !(dv5 && !o.dv) && !big;
  const aOk = !aSel || o.acodecs.has(aSel.codec);
  // HEVC märkt hev1 (eller Dolby Vision märkt dvhe) i MP4/MOV spelar inte Apples AVPlayer – filen gav fel och spelaren
  // fick fråga igen. Bilden kopieras i stället till fMP4 märkt hvc1/dvh1 (remux), som Plex "direct stream".
  const appleTag = avPlayerLike(o) && v?.codec === 'hevc' && ['hev1', 'dvhe'].includes(v.tag);
  const audioDefault = !aSel || aSel === defAudio || o.localAudio;
  let mode, fmt = 'ts', tag = '';
  let am = audioPlan(aSel, o);
  // Nattläge/tydligare dialog: ljudet filtreras och blir AAC stereo, så filen kan inte skickas direkt –
  // bilden kopieras ändå när det går (remux)
  const comfort = !!(aSel && (o.night || o.dialog));
  // Familjefilter (o.mute = tysta intervall ur familyfilter.js): servern tystar ljudet med ett volymfilter – också omkodat ljud
  const fam = !!(aSel && o.mute?.length);
  if (comfort || fam) am = 'aac';
  // Öppen GOP som webbläsarens avkodare inte kan börja mitt i (opengop.js). Från början remuxas filen ändå – första
  // nyckelbilden är alltid IDR, och remux startar snabbast. Börjar uppspelningen efter andra nyckelbilden (Fortsätt
  // titta) kodas bilden om direkt. Spolning i en sådan remux: spelaren byter själv till omkodning (gop i svaret).
  // gop 'ra' (öppen GOP där ra räcker) går också till webbspelaren: den tömmer bufferten före en spolning inom den (video.js)
  // Apples AVPlayer (nhls=1, avp=1) klarar varken 'tc' eller 'ra': börjar TS-remuxen på en nyckelbild som inte är IDR
  // spelar ljudet men bilden kommer först många sekunder senare (macOS-jobbet, Fortsätt titta från 14 s: första bilden
  // vid 26 s ('tc') och 24,9 s ('ra') – lika med och utan seek, med seek-tolerans 0 och med ra=). Därför omkodas
  // Fortsätt titta i alla filer med öppen GOP där. Från början remuxas de som förut (första nyckelbilden är IDR).
  // Spolning med AVPlayers egen seek utanför bufferten i en sådan remux fastnade helt (tiden stod still vid nyckelbilden
  // före målet i 150 s; inom bufferten gick det på 0,5 s). AVPlayer får därför gop 'tc' i svaret för båda sorterna:
  // appen (SeekCore.gopRestart) och Safari (video.js) startar om strömmen vid målet, och då omkodas den här.
  const gopKind = o.mse && !o.nativeHls && v?.codec === 'h264' ? gopOf(it) : null;
  // Expo-appen på Android (exo=1) skickar också nhls=1 men spelar med ExoPlayer: remux som förut
  const avTc = (o.avPlayer || (o.nativeHls && !o.exo)) && v?.codec === 'h264' && ['tc', 'ra'].includes(gopOf(it));
  const kf2 = (keyframesReady(it) || [])[1] ?? 0;
  // H.264-remux i fMP4 i stället för TS för Apples spelare som säger att de klarar det (fmp4=1, Apple-appen). Bara när
  // TS skulle bli sämre: Dolby Digital (Plus/Atmos) på iPhone/iPad, som AVPlayer inte spelar i TS (blev AAC stereo), och
  // öppen GOP, där AVPlayer inte kan börja mitt i en TS-remux (Fortsätt titta och spolning kodades om). Apple TV
  // spelar Dolby i TS och får TS som förut för övriga filer. Kräver en komplett nyckelbildslista (varje GOP blir ett
  // segment, som för HEVC). Stängs av med APPLE_FMP4=0 (allt) eller APPLE_OPENGOP_FMP4=0 (öppen GOP omkodas som förut).
  const h264Fmp4 = o.fmp4 && avPlayerLike(o) && v?.codec === 'h264' && !hi10 && fmp4Allowed().any;
  const dolbyTs = o.nativeHls && (am === 'eac3' || (am === 'copy' && aSel && ['ac3', 'eac3'].includes(aSel.codec)));
  // Öppen GOP i fMP4 bara när det är tillåtet – annars TS och omkodning som förut, även med Dolby
  const avcFmp4 = h264Fmp4 && (avTc ? fmp4Allowed().openGop : dolbyTs) && (o.assumeKf || keyframesFull(it) === true);
  const gopTc = (gopKind === 'tc' || (avTc && !avcFmp4)) && (o.start || 0) >= kf2 - 0.05;
  if (!comfort && !fam && !burn && !scale && !tonemap && vOk && !appleTag && aOk && audioDefault && ext && o.containers.has(ext) && o.force !== 'hls' && o.force !== 'transcode') mode = 'direct';
  else if (!burn && !scale && !tonemap && !gopTc && !big && o.force !== 'transcode' && v?.codec === 'h264' && !hi10 && (o.assumeKf || remuxBounds(it, 'ts'))) {
    mode = 'remux';
    if (avcFmp4) { fmt = 'fmp4'; tag = 'avc1'; }
  }
  else if (!burn && !scale && !tonemap && o.force !== 'transcode' && v?.codec === 'hevc' && vOk && (o.assumeKf || remuxBounds(it, 'fmp4'))) {
    mode = 'remux'; fmt = 'fmp4'; tag = dv5 ? 'dvh1' : 'hvc1';
  } else mode = 'transcode';
  // Omkodning blir alltid 8 bitar (H.264, HEVC Main eller AV1), som inte ska bära HDR: HDR-källor tonmappas då även
  // för en HDR-skärm. (Annars märks bilden som PQ/BT.2020 i 8 bitar – iPhone vägrar avkoda den och andra visar bleka färger.)
  if (mode === 'transcode' && it.hdr && !tonemap) { tonemap = true; reasons.push(reason('tonemap', { hdr: it.hdr.toUpperCase() })); }
  if (mode === 'transcode' && tonemap && dv5 && !dv5Ok()) reasons.push(reason('dv5'));
  // HEVC/AV1 när klienten klarar det och en kodare finns (fMP4); annars H.264 i MPEG-TS
  const vc = mode === 'transcode' ? pickVcodec(o.tc) : 'h264';
  if (vc !== 'h264') { fmt = 'fmp4'; tag = vc === 'hevc' ? 'hvc1' : ''; reasons.push(reason('encode', { codec: VC_LABEL[vc], encoder: encoderFor(vc).name })); }
  // Safaris egen HLS-spelare (iPhone) klarar inte Dolby Digital i MPEG-TS-segment – filmen startar aldrig.
  // I fMP4 (HEVC-remux) fungerar det; i TS blir ljudet AAC.
  // Detsamma gäller surround som konverteras till E-AC-3 (DTS, TrueHD, FLAC 5.1) – i TS blir det AAC.
  if (o.nativeHls && mode !== 'direct' && fmt === 'ts' && (am === 'eac3' || (am === 'copy' && aSel && ['ac3', 'eac3'].includes(aSel.codec)))) am = 'aac';
  // Bild och ljud i samma skäl ("bilden kopieras …, ljudet konverteras …"), som förut – reasonsIn översätter delarna
  if (mode === 'remux') reasons.push((fmt !== 'fmp4' || tag === 'avc1' ? reason('remux') : it.hdr ? reason('remuxHdr', { hdr: it.hdr.toUpperCase() }) : reason('remuxHevc')) +
    (am === 'aac' ? ', ' + reason('aac') : am === 'eac3' ? ', ' + reason('eac3') : ''));
  if (mode !== 'direct' && am === 'copy' && aSel && ['ac3', 'eac3'].includes(aSel.codec)) reasons.push(reason(aSel.codec === 'eac3' ? 'ddp' : 'dd'));
  if (mode === 'transcode' && gopTc && o.force !== 'transcode' && !burn && !scale && !tonemap) reasons.push(reason(gopKind === 'tc' ? 'gopWeb' : 'gopApp'));
  // Omkodning för att den uppmätta bandbredden inte räcker för filen (routes/playback.js sätter forceWhy)
  if (mode === 'transcode' && o.force === 'transcode' && o.forceWhy === 'bandwidth') reasons.push(reason('bandwidth'));
  if (mode === 'transcode' && o.forceWhy === 'parts') reasons.push(reason('parts'));
  if (mode === 'transcode' && !reasons.length) {
    if (!vOk) reasons.push(big && o.vcodecs.has(v.codec) ? reason('vsize', { codec: VC_LABEL[v.codec] || v.codec, q: o.vmax.get(v.codec) })
      : hi10 ? reason('h264bit10') : reason('vcodec', { codec: v?.codec || '?' }));
    else if (['h264', 'hevc'].includes(v?.codec) && !keyframesReady(it)) reasons.push(reason('keyframes'));
    else reasons.push(reason('format'));
  }
  if ((mode === 'remux' || mode === 'transcode') && !o.assumeKf && !isStack(it)) computeKeyframes(it).catch(() => {});
  // Indexerad före öppen GOP-provet (äldre installation): prova nu, så att nästa uppspelning väljer rätt
  if ((o.mse || o.nativeHls || o.avPlayer) && mode === 'remux' && (fmt === 'ts' || tag === 'avc1') && !o.assumeKf && gopOf(it) == null && keyframesReady(it)) probeGop(it).catch(() => {});
  if (comfort) reasons.push(reason(o.night && o.dialog ? 'nightDialog' : o.night ? 'night' : 'dialog'));
  if (fam) reasons.push(reason('family'));
  // Utanför hemmet vid omkodning: ljudet blir AAC stereo 128 kbit/s (surround och Dolby tar 0,4–0,6 Mbit/s
  // som behövs bättre till bilden på en mobil uppkoppling)
  let ab = null;
  if (o.remote && mode === 'transcode') { if (am !== 'aac') reasons.push(reason('remote')); am = 'aac'; ab = 128; }
  // HDR-remux till Apples spelare (AVPlayer: iPhone, iPad, Apple TV, Safari): mastern listar också en omkodad SDR-variant
  // (sdrAltVariant). AVPlayer väljer bort HDR-varianter (VIDEO-RANGE) som enheten inte vill spela just då, och utan någon
  // variant kvar blev felet NSURLErrorDomain -1002 "URL som inte stöds" (supportärende #6: HEVC HDR i 2160p från MKV).
  // Med SDR-varianten spelar även appar som inte själva byter till omkodning (iOS 1.6.0).
  // Appen som säger att skärmen visar HDR (sdralt=0) får ingen SDR-variant: AVPlayer bytte annars ner till den när
  // nätet inte räckte för 4K, och den omkodningen (4K HDR → 1080p SDR) går långsammare än realtid på en processor –
  // starten drog ut och filmen buffrade. Med bara remuxen buffrar spelaren i stället för att byta.
  const sdrAlt = mode === 'remux' && fmt === 'fmp4' && !!it.hdr && avPlayerLike(o) && !(o.noSdrAlt && o.hdr);
  // Större bild än enheten spelar (vmax, t.ex. Apple TV HD och Raspberry Pi): omkodningen sänker till enhetens gräns
  // även när ingen kvalitet valts (förut blev det 4K-omkodning, som enheten inte heller spelar)
  const lim = big && mode === 'transcode' ? String(o.vmax.get(v.codec)) : null;
  let qOut = lim && QUALITIES[lim]?.h && (!Q.h || Q.h > QUALITIES[lim].h) ? lim : o.q;
  // Inbränning av en bildundertext i en film större än 1080p: högst 1080p (även med Original). Undertexten är oftast
  // gjord för 1080p, och 4K med inbränning och tonmappning hinner processorn inte koda i realtid (10 s film tog 31 s
  // att koda i ett prov på 4 kärnor, 1080p ett par sekunder). Stängs av med BURN_1080=0.
  if (burnCap(mode, burn, v, QUALITIES[qOut])) {
    qOut = '1080';
    const h = Math.max(+v.height || 0, Math.round((+v.width || 0) * 9 / 16));
    reasons.push(reason('burnScale', { src: h >= 1800 ? '4K' : h + 'p' }));
  }
  return { mode, reasons, audio: aSel ? String(aSel.index) : '', audioMode: am, ab, burn, tonemap, q: qOut, fmt, tag, hdr: mode === 'remux' ? it.hdr : null,
    night: comfort && !!o.night, dialog: comfort && !!o.dialog, vc, vcodec: mode === 'transcode' ? vc : v?.codec || null, ff: fam,
    gop: mode === 'remux' && fmt === 'ts' ? (gopKind === 'tc' || gopKind === 'ra' ? gopKind : avTc ? 'tc' : null) : null, gopIdr: kf2, sdrAlt };
}
/** Ska inbränningen sänkas till 1080p? Bilden räknas på bredden också (2,39:1-film i 4K är 3840×1608), se decide */
export function burnCap(mode, burn, v, Q, env = process.env) {
  if (mode !== 'transcode' || !burn || env.BURN_1080 === '0' || (Q?.h && Q.h <= 1080)) return false;
  return Math.max(+v?.height || 0, Math.round((+v?.width || 0) * 9 / 16)) > 1080 * 1.05;
}
/** APPLE_FMP4 / APPLE_OPENGOP_FMP4 (standard 1): H.264-remux i fMP4 till Apple-appen, se decide */
export function fmp4Allowed(env = process.env) {
  const any = env.APPLE_FMP4 !== '0';
  return { any, openGop: any && env.APPLE_OPENGOP_FMP4 !== '0' };
}
/** Apples AVPlayer: avp=1 (apparna), nhls=1 (iPhone-appen, Safari) – men inte Expo på Android (exo=1, ExoPlayer) */
const avPlayerLike = (o) => !!(o.avPlayer || (o.nativeHls && !o.exo));
function copyAudio(a, o) { return ['aac', 'mp3', 'ac3', 'eac3'].includes(a.codec) && o.acodecs.has(a.codec) && (a.codec !== 'aac' || (a.channels || 2) <= 6); }
// Ljud: skicka orört om enheten klarar det; annars surround → Dolby Digital Plus 5.1 (om enheten klarar E-AC-3), annars AAC stereo
function audioPlan(a, o) {
  if (!a) return 'aac';
  if (copyAudio(a, o)) return 'copy';
  if ((a.channels || 2) > 2 && o.acodecs.has('eac3')) return 'eac3';
  return 'aac';
}

// Parametrar som identifierar en HLS-session (och följer med i alla segment-URL:er)
export function hlsParams(d, o, token) {
  // pid: en egen omkodningssession per uppspelning – två enheter på samma konto som tittar på samma titel
  // ska inte stoppa varandras ffmpeg
  const p = new URLSearchParams({ mode: d.mode, q: d.q, audio: d.audio, am: d.audioMode, burn: d.burn, tm: d.tonemap ? '1' : '0', fmt: d.fmt, tag: d.tag || '',
    pid: crypto.randomBytes(4).toString('hex') });
  if (d.hdr) p.set('vr', d.hdr === 'hlg' ? 'HLG' : 'PQ');
  // Anpassningsbar kvalitet: mastern listar även lägre steg (bara vid omkodning med automatisk kvalitet)
  if (d.abr && d.mode === 'transcode') p.set('abr', '1');
  if (d.ab) p.set('ab', String(d.ab));
  if (d.mode === 'transcode' && d.vc && d.vc !== 'h264') p.set('vc', d.vc);
  // Processorn (även HEVC/AV1-kodaren och H.264 som reserv): 1 s första segment. Grafikkortet slås aldrig på under
  // körningen (bara av, disableHw), så en ström som börjat med processorn fortsätter med den
  if (d.mode === 'transcode' && HW === 'none') p.set('h1', '1');
  if (d.night) p.set('night', '1');
  if (d.dialog) p.set('dialog', '1');
  if (d.ff) p.set('ff', '1');
  // Uppmätt bandbredd (kbit/s): mastern listar steget som passar först (Apple-enheter börjar på första varianten)
  if (d.startBw) p.set('sbw', String(d.startBw));
  if (d.sdrAlt) p.set('sdr', '1');
  // Apples spelare: mastern listar förhandsbilderna som I-frame-spellista när de är klara (iframes.js)
  if (avPlayerLike(o) && iframes.setting() !== '0') p.set('ifr', '1');
  if (o.hlsSubs) p.set('hlssubs', '1');
  if (token) p.set('t', token);
  return p;
}
function readParams(q) {
  return {
    mode: q.get('mode') === 'remux' ? 'remux' : 'transcode', q: isQuality(q.get('q')) ? q.get('q') : 'orig',
    audio: /^\d{1,3}$/.test(q.get('audio') || '') ? String(parseInt(q.get('audio'))) : '',
    audioMode: ['copy', 'eac3', 'aac'].includes(q.get('am')) ? q.get('am') : 'aac',
    fmt: q.get('fmt') === 'fmp4' ? 'fmp4' : 'ts', tag: ['hvc1', 'dvh1', 'avc1'].includes(q.get('tag')) ? q.get('tag') : '',
    burn: /^e\d+$/.test(q.get('burn') || '') ? q.get('burn') : '', tonemap: q.get('tm') === '1', hlsSubs: q.get('hlssubs') === '1',
    vr: ['PQ', 'HLG'].includes(q.get('vr')) ? q.get('vr') : '',
    pid: /^[0-9a-f]{8}$/.test(q.get('pid') || '') ? q.get('pid') : '', abr: q.get('abr') === '1',
    ab: [96, 128, 160, 192].includes(+q.get('ab')) ? +q.get('ab') : null,
    startBw: Math.max(0, Math.min(1e6, parseInt(q.get('sbw')) || 0)) || null,
    night: q.get('night') === '1', dialog: q.get('dialog') === '1', ff: q.get('ff') === '1',
    vc: ['hevc', 'av1'].includes(q.get('vc')) ? q.get('vc') : 'h264',
    // Sekunden där uppspelningen börjar (Fortsätt titta): korta segment just där, se segmentsOf
    hs: Math.max(0, Math.min(1e6, Math.floor(+q.get('hs') || 0))),
    // Omkodning med 1 s första segment (processorn, se FIRST_SHORT). Står i adressen: spellistan och ffmpeg ska ha
    // samma gränser även om något ändras under uppspelningen
    h1: q.get('h1') === '1',
    // Startposition i spellistan (EXT-X-START) för spelare som annars börjar på segment 0 (Safaris egen HLS)
    xs: Math.max(0, Math.min(1e6, Math.floor(+q.get('xs') || 0))),
    // HDR-remux: mastern listar också en omkodad SDR-variant (sdrAltVariant)
    sdr: q.get('sdr') === '1',
    // Apples spelare: I-frame-spellistan i mastern (iframeLine)
    ifr: q.get('ifr') === '1'
  };
}
/**
 * Över kvalitetstaket cap ('720' …, kvalitetstak per användare utanför hemmet)? direct = filen skickas som den är;
 * annars avgör adressens HLS-parametrar: remux skickar källans bild, omkodning höjden för q (orig = källans).
 */
export function exceedsQuality(it, query, cap, direct = false) {
  const C = isQuality(cap) ? QUALITIES[cap] : null;
  if (!C?.h) return false;
  const v = videoOf(it), srcKbps = it.size && it.duration ? it.size * 8 / it.duration / 1000 : 0;
  const srcOver = !!((v?.height && v.height > C.h) || (C.br && srcKbps > C.br * 1.3));
  if (direct) return srcOver;
  const d = readParams(query);
  if (d.mode === 'remux') return srcOver;
  const Q = QUALITIES[d.q];
  return Q.h ? Q.h > C.h : !!(v?.height ? v.height > C.h : true);
}
// Omkodning: H.264 i MPEG-TS, HEVC/AV1 i fMP4 (fmt och tag följer av vc). Remux behåller vc = h264 (används inte).
const normParams = (d) => {
  if (d.mode !== 'remux') { d.fmt = d.vc !== 'h264' ? 'fmp4' : 'ts'; d.tag = d.vc === 'hevc' ? 'hvc1' : ''; } else d.vc = 'h264';
  return d;
};
/** Videons bithastighetstak (kbit/s) för kvalitetssteget och codec – HEVC/AV1 behöver mindre för samma kvalitet */
export const videoKbps = (q, vc = 'h264') => QUALITIES[q]?.br ? Math.round(QUALITIES[q].br * (VC_FACTOR[vc] || 1)) : null;
const withT = (p, q) => { const t = q.get('t'); if (t) p.set('t', t); return p; };

// ---------------- anpassningsbar kvalitet (ABR) ----------------
// Lägre steg som spelaren får växla ner till. Varje steg är en egen omkodningssession (q ingår i nyckeln)
// och omkodas först när spelaren faktiskt hämtar dess segment. Segmentgränserna (fasta SEG s) och
// tidsstämplarna (output_ts_offset) är identiska mellan stegen, så bytena blir sömlösa.
const ABR_STEPS = ['1080', '720', '480', '360'];
const audioKbps = (d) => d.audioMode === 'eac3' ? 640 : d.audioMode === 'copy' ? 640 : (d.ab || 192);
/** Varianter för mastern: [{ q, h, w, bw }] – vald kvalitet först, sedan lägre steg (≤ källans höjd och ≤ vald kvalitet) */
export function abrVariants(it, d) {
  const v = videoOf(it);
  const srcH = v?.height || 0;
  const size = (q) => {
    const Q = QUALITIES[q];
    const h = Q.h && (!srcH || srcH > Q.h) ? Q.h : srcH || Q.h || 720;
    const w = v?.width && v?.height ? Math.round(v.width * h / v.height / 2) * 2 : Math.round(h * 16 / 9 / 2) * 2;
    // Taket är lägre för HEVC/AV1 (samma kvalitet); utan tak är det en uppskattning som inte sänks
    const vk = Q.br ? videoKbps(q, d.mode === 'transcode' ? d.vc : 'h264') : h >= 2000 ? 40000 : h >= 1000 ? 12000 : 6000;
    // BANDWIDTH är toppvärdet: maxrate + marginal för buffert och muxning + ljud
    return { q, h, w, bw: Math.round((vk * 1.1 + audioKbps(d)) * 1000) };
  };
  const top = size(d.q);
  const out = [top];
  if (!(d.abr && d.mode === 'transcode')) return out;
  for (const q of ABR_STEPS) if (QUALITIES[q].h < top.h && (!srcH || QUALITIES[q].h <= srcH)) out.push(size(q));
  return out;
}

/** ",FRAME-RATE=23.976" för mastern (källans bildfrekvens, som omkodningen behåller); tomt när den inte är känd */
export const frameRate = (v) => v?.fps > 0 && v.fps <= 240 ? `,FRAME-RATE=${(+v.fps).toFixed(3)}` : '';
/** EXT-X-START: var uppspelningen börjar (xs ur adressen) – för spelare som annars börjar på segment 0 */
const startTag = (it, d) => d.xs > 0 && d.xs < it.duration - 1 ? `#EXT-X-START:TIME-OFFSET=${d.xs},PRECISE=YES\n` : '';
export function serveMaster(res, it, query) {
  const d = normParams(readParams(query));
  if (d.abr && d.mode === 'transcode') return serveAbrMaster(res, it, query, d);
  const v = videoOf(it);
  const Q = QUALITIES[d.q];
  const h = Q.h && v?.height > Q.h ? Q.h : v?.height || 720;
  const w = v?.width && v?.height ? Math.round(v.width * h / v.height / 2) * 2 : Math.round(h * 16 / 9);
  // Med kvalitetsgräns: samma toppvärde som i ABR-mastern (taket + marginal + ljud). Tidigare angavs bara
  // bildens tak, och segmenten (med ljud och TS-omkostnad) låg upp till 20 % över BANDWIDTH.
  const bw = Q.br ? abrVariants(it, d)[0].bw : (d.mode === 'remux' ? Math.max(4000, Math.round((it.size * 8 / (it.duration || 1)) / 1000)) : h >= 2000 ? 40000 : h >= 1000 ? 12000 : 6000) * 1000;
  const params = new URLSearchParams(query); params.delete('hlssubs');
  const subs = subsMedia(it, query, d);
  let m = '#EXTM3U\n#EXT-X-VERSION:4\n' + startTag(it, d) + subs.m;
  // VIDEO-RANGE talar om för Apple-enheter att strömmen är HDR (krävs för att HDR-läget ska slås på)
  const vr = d.mode === 'remux' && d.vr ? `,VIDEO-RANGE=${d.vr}` : '';
  const alt = vr ? sdrAltVariant(it, query) : null;
  // FRAME-RATE på varje variant: Apple TV byter då skärmens bildfrekvens till filmens (Anpassa innehåll → bildfrekvens),
  // så att 24p-film inte hackar på 60 Hz – utan attributet gör Apple TV det bara vid direktuppspelning. Med en
  // SDR-variant bredvid HDR-varianten kräver AVPlayer det också (annars -12642 "HDR alternate is missing FRAME-RATE").
  // Omkodningen behåller källans bildfrekvens.
  const fr = frameRate(v);
  m += `#EXT-X-STREAM-INF:BANDWIDTH=${bw},RESOLUTION=${w}x${h}${fr}${vr}${subs.attr}\nindex.m3u8?${params}\n`;
  if (alt) m += `#EXT-X-STREAM-INF:BANDWIDTH=${alt.bw},RESOLUTION=${alt.w}x${alt.h}${fr},VIDEO-RANGE=SDR${subs.attr}\nindex.m3u8?${alt.params}\n`;
  m += iframeLine(it, query, d, !!vr || d.fmt === 'fmp4');
  send(res, 200, m, { 'Content-Type': 'application/vnd.apple.mpegurl' });
}
/**
 * Förhandsbilderna i Apples egen tidslinje (AVPlayerViewController på Apple TV) och vid snabbspolning:
 * #EXT-X-I-FRAME-STREAM-INF när I-frame-filen är färdig och kontrollerad (iframes.js) – annars görs den i bakgrunden
 * och nästa uppspelning får den. Bara för Apples spelare (ifr=1) och TS-strömmar: med fMP4 (H.264 till Apple-appen,
 * HEVC, HDR) stannade AVPlayers snabbspolning vid första bilden i provet (IFRAME_PLAYLIST=alla: även där).
 */
function iframeLine(it, query, d, special) {
  if (!d.ifr || !iframes.wanted(special)) return '';
  const idx = iframes.ready(it);
  if (!idx) { iframes.ensure(it); return ''; }
  return iframes.masterLine(idx, `iframes.m3u8?${withT(new URLSearchParams({ v: String(it.mtime | 0) }), query)}`);
}
/** I-frame-spellistan (#EXT-X-I-FRAMES-ONLY): bilderna som BYTERANGE i iframes.mp4 */
export function serveIframePlaylist(res, it, query) {
  const idx = iframes.setting() !== '0' ? iframes.ready(it) : null;
  if (!idx) return fail(res, 404, 'Inga förhandsbilder för spolning');
  send(res, 200, iframes.playlist(idx, `iframes.mp4?${withT(new URLSearchParams({ v: String(it.mtime | 0) }), query)}`), { 'Content-Type': 'application/vnd.apple.mpegurl' });
}
/** iframes.mp4 med byteintervall (Range), som spelaren hämtar bild för bild */
export function serveIframeFile(req, res, it) {
  const idx = iframes.setting() !== '0' ? iframes.ready(it) : null;
  if (!idx) return fail(res, 404, 'Inga förhandsbilder för spolning');
  streamFile(req, res, iframes.file(it), idx.size, { 'Content-Type': 'video/mp4', 'Cache-Control': 'private, max-age=3600' });
}
/**
 * SDR-varianten bredvid en HDR-remux (sdr=1 i adressen, satt av decide för Apples spelare): samma uppspelning (pid,
 * token, ljudspår, startposition) men omkodad till H.264 i MPEG-TS, tonmappad till SDR, högst 1080p och med AAC-ljud
 * (AVPlayer på iPhone spelar inte Dolby i TS). Den listas efter HDR-varianten: en enhet som spelar HDR börjar på
 * remuxen, och AVPlayer byter inte mellan HDR och SDR under uppspelningen. Väljer AVPlayer bort HDR-varianten (fel
 * -1002 när den var ensam) spelas den här, och omkodningen startar först när spelaren hämtar dess första segment.
 * → { params, bw, w, h } eller null (inte en HDR-remux med sdr=1).
 */
export function sdrAltVariant(it, query) {
  const d = normParams(readParams(query));
  if (d.mode !== 'remux' || !d.sdr || !d.vr) return null;
  const v = videoOf(it);
  const q = v?.height && v.height > 1080 ? '1080' : 'orig';
  const h = q === '1080' ? 1080 : v?.height || 720;
  const w = v?.width && v?.height ? Math.round(v.width * h / v.height / 2) * 2 : Math.round(h * 16 / 9 / 2) * 2;
  const p = new URLSearchParams(query);
  for (const k of ['hlssubs', 'sdr', 'vr', 'tag', 'abr', 'sbw', 'vc']) p.delete(k);
  p.set('mode', 'transcode'); p.set('q', q); p.set('tm', '1'); p.set('fmt', 'ts'); p.set('am', 'aac'); p.delete('ab');
  // Processorn: 1 s första segment, som hlsParams sätter för omkodning
  if (HW === 'none') p.set('h1', '1'); else p.delete('h1');
  const vk = videoKbps(q, 'h264') || (h >= 1000 ? 12000 : 6000);
  return { params: p, bw: Math.round((vk * 1.1 + 192) * 1000), w, h };
}

function subsMedia(it, query, d) {
  let m = '', attr = '';
  if (!d.hlsSubs) return { m, attr };
  const subs = subtitlesOf(it).filter(s => !s.bitmap);
  for (const s of subs) {
    const sp = withT(new URLSearchParams(), query);
    m += `#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="${m3uAttr(s.label || s.id)}",LANGUAGE="${m3uAttr(s.lang || 'und')}",AUTOSELECT=${s.forced ? 'YES' : 'NO'},DEFAULT=NO,FORCED=${s.forced ? 'YES' : 'NO'},URI="subs-${s.id}.m3u8?${sp}"\n`;
  }
  if (subs.length) attr = ',SUBTITLES="subs"';
  return { m, attr };
}
// Mastern listar steget som ryms i den uppmätta bandbredden (sbw) först – iPhone/Safari börjar på första varianten
// och byter annars ner först efter att ha fastnat på ett för tungt steg. hls.js väljer samma steg: webbspelaren ger
// den 80 % av samma mätning som bandbreddsgissning (hlsconfig.js startEstimate), och hls.js tar det högsta steg som
// ryms i gissningen.
// Utan mätning (provet misslyckades eller hann inte, eller en app som inte mäter) gäller gissningen UNKNOWN_KBPS –
// samma som webbspelaren ger hls.js. Förut listades taket (1080, ≈ 9 Mbit/s) först medan hls.js gissade 6 Mbit/s och
// började på 720, så att förstarten var bortkastad. En okänd uppkoppling börjar hellre på ett steg som kommer snabbt
// (ett mätprov som inte hinner på 1,5 s tyder på en långsam uppkoppling): spelaren byter upp när den mätt själv.
const UNKNOWN_KBPS = 6000;
function abrOrder(it, d) {
  const vs = abrVariants(it, d);
  const budget = (d.startBw ? d.startBw * 0.8 : UNKNOWN_KBPS) * 1000;
  const fit = vs.find(x => x.bw <= budget) || vs[vs.length - 1];
  return [fit, ...vs.filter(x => x !== fit)];
}
/** ABR: strömadressen (hlsParams) för steget som mastern listar först – det spelaren troligast börjar med och som
 *  /playback förstartar. Annat än ABR: adressen oförändrad. */
export function abrStartQuery(it, query) {
  const d = normParams(readParams(query));
  if (!(d.abr && d.mode === 'transcode')) return query;
  const q = new URLSearchParams(query); q.set('q', abrOrder(it, d)[0].q);
  return q;
}
// Flera varianter: vald kvalitet först (Apple-enheter startar på första varianten), sedan fallande
function serveAbrMaster(res, it, query, d) {
  const subs = subsMedia(it, query, d);
  let m = '#EXTM3U\n#EXT-X-VERSION:4\n#EXT-X-INDEPENDENT-SEGMENTS\n' + startTag(it, d) + subs.m;
  for (const x of abrOrder(it, d)) {
    const params = new URLSearchParams(query); params.delete('hlssubs'); params.set('q', x.q);
    m += `#EXT-X-STREAM-INF:BANDWIDTH=${x.bw},RESOLUTION=${x.w}x${x.h}${frameRate(videoOf(it))}${subs.attr}\nindex.m3u8?${params}\n`;
  }
  m += iframeLine(it, query, d, false);
  send(res, 200, m, { 'Content-Type': 'application/vnd.apple.mpegurl' });
}

export function serveSubPlaylist(res, it, sid, query) {
  const sp = withT(new URLSearchParams({ hls: '1' }), query);
  const d = Math.ceil(it.duration || 1);
  send(res, 200, `#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:${d}\n#EXT-X-MEDIA-SEQUENCE:0\n#EXT-X-PLAYLIST-TYPE:VOD\n#EXTINF:${(it.duration || 1).toFixed(3)},\n../subs/${sid}.vtt?${sp}\n#EXT-X-ENDLIST\n`,
    { 'Content-Type': 'application/vnd.apple.mpegurl' });
}

/** Omkodningens segmentstarter: 0, 2, 4, 6, 12 … – och med hs (≥ SEG) korta segment även där uppspelningen börjar:
 *  … G, B, B+2, B+4, B+6, B+12 … där B = hs avrundat nedåt till jämn sekund och G = sista vanliga gränsen före B.
 *  h1: första segmentet där uppspelningen börjar är 1 s (0, 1, 2, 4, 6 … resp. B, B+1, B+2, B+4, B+6 …) */
export function transcodeStarts(duration, hs = 0, h1 = false) {
  const end = duration - 0.5;
  const head = (b) => h1 ? [b, b + FIRST_SHORT, ...HEAD.slice(1).map(t => b + t)] : HEAD.map(t => b + t);
  const starts = head(0).filter(t => t === 0 || t < end);
  const B = hs >= SEG ? Math.floor(hs / 2) * 2 : 0;
  if (!B || B + 2 >= end) { for (let t = SEG; t < end; t += SEG) starts.push(t); return starts; }
  for (let t = SEG; t < B; t += SEG) starts.push(t);
  for (const t of head(B)) if (t < end) starts.push(t);
  for (let t = B + SEG; t < end; t += SEG) starts.push(t);
  return starts;
}
function segmentsOf(it, d) {
  if (d.mode === 'remux') {
    const b = remuxBounds(it, d.fmt, d.hs);
    if (b) return b.map((t, i) => ({ start: t, dur: (b[i + 1] ?? it.duration) - t }));
  }
  const starts = transcodeStarts(it.duration, d.hs, d.h1);
  return starts.map((t, i) => ({ start: t, dur: (starts[i + 1] ?? it.duration) - t }));
}

export function servePlaylist(res, it, query) {
  if (!it.duration) return fail(res, 422, 'Okänd längd – kan inte strömma');
  const d = normParams(readParams(query));
  if (d.mode === 'remux' && !remuxBounds(it, d.fmt)) { d.mode = 'transcode'; normParams(d); }
  const segs = segmentsOf(it, d);
  const qs = new URLSearchParams(query); qs.set('mode', d.mode); qs.set('fmt', d.fmt); qs.delete('hlssubs');
  const target = Math.ceil(Math.max(...segs.map(s => s.dur)));
  const fm = d.fmt === 'fmp4';
  let m = `#EXTM3U\n#EXT-X-VERSION:${fm ? 7 : 3}\n#EXT-X-TARGETDURATION:${target}\n#EXT-X-MEDIA-SEQUENCE:0\n#EXT-X-PLAYLIST-TYPE:VOD\n#EXT-X-INDEPENDENT-SEGMENTS\n`;
  m += startTag(it, d);
  if (fm) m += `#EXT-X-MAP:URI="init.mp4?${qs}"\n`;
  segs.forEach((s, i) => { m += `#EXTINF:${s.dur.toFixed(6)},\nseg-${i}.${fm ? 'm4s' : 'ts'}?${qs}\n`; });
  m += '#EXT-X-ENDLIST\n';
  send(res, 200, m, { 'Content-Type': 'application/vnd.apple.mpegurl' });
}

// ---------------- ffmpeg-argument ----------------
// Källans färgegenskaper sätts uttryckligen först: efter avkodning på grafikkortet (NVDEC) saknas de ofta i
// bilderna, och då stannar zscale med "no path between colorspaces" – omkodningen kommer aldrig igång.
// Utan zscale (ffmpeg byggd utan libzimg, t.ex. Homebrews ffmpeg på macOS) stannade varje HDR-omkodning med "No such
// filter: 'zscale'" och spelaren fick HTTP 500 om och om igen. Då används i stället en tabell per färgkanal (lutrgb,
// räknas en gång): PQ/HLG → ljus (100 nits = 1, HLG som en 1000-nits skärm) → Hable-kurva för 1000 nits →
// BT.709-gamma, och sedan colorspace från BT.2020 till BT.709. Ger nästan samma bild (medelluminans 77 mot 84 av 255
// i test/fast-start.test.js), men tonmappar per kanal i stället för i linjärt ljus – mättade färger kan skifta lite.
const HABLE = (e) => `((${e})*(0.15*(${e})+0.05)+0.004)/((${e})*(0.15*(${e})+0.5)+0.06)-0.0666667`;
const HABLE_PEAK = 0.706214; // HABLE(10) – vitt för 1000 nits
const LIN = {
  pq: 'st(0,pow(val/maxval,0.0126833));st(1,100*pow(max(ld(0)-0.8359375,0)/(18.8515625-18.6875*ld(0)),6.2773438))',
  hlg: 'st(0,val/maxval);st(1,10*pow(if(lte(ld(0),0.5),ld(0)*ld(0)/3,(exp((ld(0)-0.55991073)/0.17883277)+0.28466892)/12),1.2))'
};
export function tonemapCpu(hdr, zscale = true) {
  const trc = hdr === 'hlg' ? 'arib-std-b67' : 'smpte2084';
  const src = `setparams=color_trc=${trc}:color_primaries=bt2020:colorspace=bt2020nc:range=tv,`;
  if (zscale) return src + `zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=tonemap=${TONEMAP}:desat=0,zscale=t=bt709:m=bt709:r=tv,format=yuv420p`;
  const e = `${LIN[hdr === 'hlg' ? 'hlg' : 'pq']};st(2,max(0,min(1,(${HABLE('ld(1)')})/${HABLE_PEAK})));maxval*if(lt(ld(2),0.018),4.5*ld(2),1.099*pow(ld(2),0.45)-0.099)`;
  return src + `scale=in_color_matrix=bt2020:in_range=tv,format=gbrp16le,lutrgb=r='${e}':g='${e}':b='${e}',` +
    'scale=out_color_matrix=bt2020:out_range=tv,format=yuv420p10le,setparams=color_trc=bt709:color_primaries=bt2020:colorspace=bt2020nc:range=tv,' +
    'colorspace=all=bt709:iall=bt2020:itrc=bt709:format=yuv420p,format=yuv420p';
}
// zscale saknas bara om sonderingen vid start är klar och inte hittade det (före det: zscale som förut)
const TM_CPU = (hdr) => tonemapCpu(hdr, !ffcaps.filters.size || ffcaps.filters.has('zscale'));
/** HDR → SDR med processorn för andra ffmpeg-körningar (nedladdning för offline, ögonblick, sammanfattningar) */
export const hdrToSdr = (hdr) => TM_CPU(hdr);

// Tvingade nyckelbilder exakt på segmentgränserna, relativt ffmpegs start: rel = [0, nästa gräns − start, …].
// Gränserna är några få jämna följder (2 s i de korta startsegmenten, annars SEG s), så uttrycket blir en kort kedja
// "nyckelbild nummer n ligger vid t0 + steg·(n − n0)" – den sista följden fortsätter med SEG s till filens slut.
export function forcedKeys(rel) {
  const runs = [];
  for (let i = 1; i < rel.length; i++) {
    const step = Math.round((rel[i] - rel[i - 1]) * 1000) / 1000, r = runs.at(-1);
    if (r && r.step === step) r.len++;
    else runs.push({ n0: i - 1, t0: rel[i - 1], step, len: 1 });
  }
  // Det sista segmentet i filen kan vara kortare eller längre än SEG – efter det finns inga gränser kvar
  if (!runs.length || runs.at(-1).step !== SEG) runs.push({ n0: Math.max(0, rel.length - 1), t0: rel.at(-1) ?? 0, step: SEG, len: 0 });
  const at = (r) => `gte(t,${r.t0}+${r.step}*(n_forced-${r.n0}))`;
  let e = at(runs.at(-1));
  for (let i = runs.length - 2; i >= 0; i--) e = `if(lt(n_forced,${runs[i].n0 + runs[i].len}),${at(runs[i])},${e})`;
  return 'expr:' + e;
}

// Källans färgegenskaper (före tonmappning med grafikkortet; Dolby Vision 5 får sina från RPU-metadatan i libplacebo)
const hdrParams = (hdr, dv5) => `setparams=color_trc=${hdr === 'hlg' ? 'arib-std-b67' : 'smpte2084'}:color_primaries=bt2020${dv5 ? '' : ':colorspace=bt2020nc'}:range=tv`;

function videoArgs(it, d, keys) {
  const Q = QUALITIES[d.q] || QUALITIES.orig;
  const v = videoOf(it);
  const h = Q.h && v?.height && v.height > Q.h ? Q.h : null;
  const vc = d.vc || 'h264';
  // Vilken kodare: H.264 med HW-läget; HEVC/AV1 med grafikkortet eller processorn (encoderFor), K = dess slag
  const K = vc === 'h264' ? HW : encoderFor(vc)?.kind || HW;
  const br = Q.br ? Math.round(Q.br * (VC_FACTOR[vc] || 1)) : null;
  const dv5 = !!(v?.dovi && v?.dvProfile === 5);
  // Inga B-bilder: med B-bilder börjar varje segments DTS före föregående segments sista DTS (ffmpegs TS-muxer
  // skjuter bara fram det första segmentet), och Chrome avbryter då uppspelningen ("formatet stöds inte").
  // Utan B-bilder är DTS = PTS och segmenten passar exakt ihop, oavsett kodare.
  // keys: uttrycket från forcedKeys(); true/false (tester) = från början resp. efter spolning utan korta segment
  const gop = ['-force_key_frames', typeof keys === 'string' ? keys : forcedKeys(keys ? [0, 2, 4, 6, 12] : [0, 6, 12]), '-bf', '0'];
  // Tonmappad bild märks uttryckligen som SDR/BT.709 (annars kan källans HDR-märkning följa med)
  const sdr = d.tonemap ? ['-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv'] : [];
  // Filterkedja i mjukvara (inbränning, skalning, tonmappning) innan ev. hårdvaruuppladdning
  const sw = [];
  // Flätad källa (DVB/DVD/Blu-ray 1080i, MPEG-2 i TS): avfläta först – annars kodas kammen in i H.264-bilden,
  // som märks progressiv. deint=interlaced rör bara bilder som är märkta som flätade.
  if (/^(tt|bb|tb|bt)$/.test(v?.field || '')) sw.push('yadif=mode=0:deint=interlaced');
  // 4K med processorn: snabbare skalning (skillnaden syns inte vid nedskalning) och snabbare kodarläge
  const big = K === 'none' && (v?.height || 0) > 1100;
  if (h) sw.push(big ? `scale=-2:${h}:flags=bilinear` : `scale=-2:${h}`);
  const enc = [...encArgs(K, vc, br, big, v?.fps), ...sdr, ...gop];
  // Hela kedjan på grafikkortet: inte vid inbränning eller avflätning (görs med processorn), bara för format som
  // grafikkortet avkodar (H.264/HEVC i 4:2:0, 8 eller 10 bitar). Bredden räknas ut här (jämn, samma bildformat).
  const gpuOk = K === HW && !d.burn && !sw.some(f => f.startsWith('yadif')) && ['h264', 'hevc'].includes(v?.codec)
    && /^(yuvj?420p|yuv420p10le)$/.test(v?.pix || '') && v?.width > 0 && v?.height > 0;
  const oh = h || v?.height, ow = Math.max(2, Math.round(v?.width * oh / v?.height / 2) * 2);
  const sp = d.tonemap ? hdrParams(it.hdr, dv5) + ',' : '';
  if (gpuOk && HW === 'nvenc' && gpuPipe.cuda) {
    // Tonmappning: tonemap_cuda › libplacebo › tonemap_opencl › processorn efter nedskalning. Dolby Vision 5 bara libplacebo.
    const tm = !d.tonemap ? null : dv5 ? (gpuTm.placeboCuda ? 'placeboCuda' : 'cpu')
      : gpuTm.cuda ? 'cuda' : gpuTm.placeboCuda ? 'placeboCuda' : gpuTm.openclCuda ? 'openclCuda' : 'cpu';
    if (tm !== 'cpu' || gpuPipe.cudaTm) {
      const sc = `scale_cuda=${ow}:${oh}:format=${d.tonemap ? 'p010le' : 'nv12'}`;
      const vf = !tm ? sc
        : tm === 'cuda' ? `${sp}${sc},${cudaTmFilter()}`
        : tm === 'placeboCuda' ? `${sp}${sc},hwdownload,format=p010le,hwupload,${plFilter()},hwdownload,format=yuv420p`
        : tm === 'openclCuda' ? `${sp}${sc},hwdownload,format=p010le,hwupload,${oclFilter()},hwdownload,format=nv12`
        : `${sc},hwdownload,format=p010le,${TM_CPU(it.hdr)}`;
      const pre = tm === 'placeboCuda' ? VK_DEV : tm === 'openclCuda' ? OCL_DEV : [];
      return { pre, dec: ['-hwaccel', 'cuda', '-hwaccel_output_format', 'cuda'], gpu: 'cuda', tm: tm === 'cpu' ? null : tm,
        filter: ['-vf', vf], map: ['-map', '0:v:0'], enc };
    }
  }
  if (gpuOk && HW === 'vaapi' && gpuPipe.vaapi) {
    const pl = d.tonemap && gpuTm.placeboVaapi;
    const vf = pl ? `${sp}scale_vaapi=w=${ow}:h=${oh}:format=p010,hwmap=derive_device=vulkan,${plFilter('nv12')},hwmap=derive_device=vaapi:reverse=1,format=vaapi`
      : (d.tonemap ? 'tonemap_vaapi=format=nv12:p=bt709:t=bt709:m=bt709,' : '') + `scale_vaapi=w=${ow}:h=${oh}:format=nv12`;
    return { pre: pl ? vaPlaceboDev() : ['-vaapi_device', VAAPI_DEV], dec: ['-hwaccel', 'vaapi', '-hwaccel_device', pl ? 'va' : VAAPI_DEV, '-hwaccel_output_format', 'vaapi'],
      gpu: 'vaapi', tm: pl ? 'placeboVaapi' : null, filter: ['-vf', vf], map: ['-map', '0:v:0'], enc };
  }
  // Processorfilter. Tonmappningen kan ändå göras på grafikkortet (libplacebo/OpenCL, programvarubilder in och ut)
  // när det finns ett – utom med VA-API, där hwupload redan använder filterenheten (tonemap_vaapi som förut).
  const useVaapiTm = d.tonemap && K === 'vaapi';
  let tm = null, tmPre = [];
  if (d.tonemap && !useVaapiTm) {
    tm = dv5 ? (gpuTm.placeboSw ? 'placeboSw' : null) : gpuTm.placeboSw ? 'placeboSw' : gpuTm.openclSw ? 'openclSw' : null;
    if (tm === 'placeboSw') { sw.push(`${sp}hwupload,${plFilter()},hwdownload,format=yuv420p`); tmPre = VK_DEV; }
    else if (tm === 'openclSw') { sw.push(`${sp}format=p010le,hwupload,${oclFilter()},hwdownload,format=nv12`); tmPre = OCL_DEV; }
    else sw.push(TM_CPU(it.hdr));
  }
  const post = K === 'vaapi' ? (useVaapiTm ? ['format=p010', 'hwupload', 'tonemap_vaapi=format=nv12:p=bt709:t=bt709:m=bt709'] : ['format=nv12', 'hwupload'])
    : K === 'qsv' ? ['format=nv12'] : ['format=yuv420p'];
  const vf = [...sw, ...post].join(',') || 'null';
  const pre = [...(K === 'vaapi' ? ['-vaapi_device', VAAPI_DEV] : []), ...tmPre];
  if (d.burn) {
    const bs = streamsOf(it).find(x => x.index === +d.burn.slice(1));
    return { pre, tm, filter: ['-filter_complex', burnGraph(d.burn.slice(1), sw, post, { subW: bs?.width, subH: bs?.height, outW: ow, outH: oh })], map: ['-map', '[vout]'], enc };
  }
  return { pre, tm, filter: ['-vf', vf], map: ['-map', '0:v:0'], enc };
}

/**
 * Filtergrafen vid inbränning av bildundertexten (strömmen nr sub). Bilden skalas och tonmappas först, och undertexten
 * läggs på den färdiga bilden: undertextens yta (subW × subH, 1920×1080 även på 4K-skivor) skalas till bilden
 * (outW × outH) med bibehållet bildförhållande och centreras. Förut lades undertexten på 4K-bilden före allt annat – i
 * övre vänstra fjärdedelen när ytan var 1080p, och tonmappningen gjorde texten grå. Okänd storlek: som förut.
 * (scale2ref med uttryck gav ingen undertext alls i ffmpeg 6.1, därför räknas storleken ut här.)
 */
export function burnGraph(sub, sw, post, { subW, subH, outW, outH } = {}) {
  const tail = post.join(',') || 'null';
  if (!(subW > 0 && subH > 0 && outW > 0 && outH > 0)) return `[0:v:0][0:${sub}]overlay=eof_action=pass:repeatlast=0,${[...sw, ...post].join(',') || 'null'}[vout]`;
  const k = Math.min(outW / subW, outH / subH);
  const w = Math.max(2, Math.round(subW * k / 2) * 2), h = Math.max(2, Math.round(subH * k / 2) * 2);
  return `[0:v:0]${sw.join(',') || 'null'}[bv];[0:${sub}]scale=${w}:${h}[bs];[bv][bs]overlay=x=(W-w)/2:y=(H-h)/2:eof_action=pass:repeatlast=0,${tail}[vout]`;
}

// Omkodning: ljudet får aldrig börja före bilden (tidsstämplarna sätts inte om, se avoid_negative_ts nedan).
// - Kopierat ljud: ffmpeg tar annars med ljudpaketen från nyckelbilden före -ss (efter spolning upp till en hel
//   GOP, flera sekunder, som överlappade föregående segment) och AAC-ljudets inledande ram från MP4-filer.
// - Omkodat ljud: AAC-kodarens inledande ram (1024 prov) får negativ tid. Det fick TS-muxern för första segmentet
//   att skjuta fram hela segmentet ~0,02 s, så att det överlappade nästa (vid 50 bilder/s en hel bild).
//   Ljudet läggs i stället 1024 prov senare (ca 0,02 s, omärkbart) i alla körningar.
const transcodeAudio = (d, it, pre = []) => d.audio === '' ? [] : d.audioMode === 'copy' ? ['-copypriorss:a', '0'] : ['-af', [...pre, ...comfortFilters(d, it), 'asetpts=PTS+1024/SR/TB'].join(',')];

// Nattläge och tydligare dialog. Filtren ändrar inte tidsstämplarna (limiterns 5 ms fördröjning gör ljudet
// senare, aldrig tidigare än bilden). Surround (5.1/7.1 i standardordning FL FR FC LFE …) mixas ner med
// centerkanalen – där dialogen ligger – förstärkt; kanalerna anges med nummer eftersom 5.1 och 5.1(side)
// har olika namn på bakkanalerna (BL/SL) men samma ordning.
export function comfortFilters(d, it) {
  if (!d.night && !d.dialog) return [];
  const a = it ? streamsOf(it).find(x => x.type === 'audio' && String(x.index) === String(d.audio)) : null;
  const ch = a?.channels || 2;
  const f = [];
  if (d.dialog && ch === 6) f.push('pan=stereo|c0=c2+0.30*c0+0.30*c4|c1=c2+0.30*c1+0.30*c5');
  else if (d.dialog && ch === 8) f.push('pan=stereo|c0=c2+0.30*c0+0.20*c4+0.20*c6|c1=c2+0.30*c1+0.20*c5+0.20*c7');
  // Talets frekvenser (1–4 kHz) lyfts
  if (d.dialog) f.push('equalizer=f=2000:t=o:w=2:g=5');
  // Nattläge: kraftig kompression av höga ljud (explosioner) och lyft av svaga (viskningar)
  if (d.night) f.push('acompressor=threshold=-30dB:ratio=6:attack=5:release=300:makeup=4');
  else f.push('acompressor=threshold=-24dB:ratio=3:attack=10:release=250:makeup=2');
  f.push('alimiter=limit=0.95');
  return f;
}
const comfortArgs = (d, it, pre = []) => { const f = d.audio !== '' && d.audioMode !== 'copy' ? [...pre, ...comfortFilters(d, it)] : []; return f.length ? ['-af', f.join(',')] : []; };
// Familjefiltret (ff=1): volymfilter för körningen som börjar på off s (kopplas av app.js – familyfilter.js muteFilters).
// Filtrets t räknas från körningens start (-ss), därför flyttas intervallen med off.
let muteHook = null, familyForce = null;
export function setMuteHook(fn) { muteHook = fn; }
// Påtvingat familjefilter (barnprofil, kopplas av app.js): sessionen tystas även när ff=1 saknas i adressen
export function setFamilyForce(fn) { familyForce = fn; }
const familyAf = (s, it, off) => { if (!s.d.ff || !muteHook) return []; try { return muteHook(it, s.user, s.d.audio, off) || []; } catch (e) { console.warn('[familjefilter]', e.message); return []; } };

function audioArgs(d) {
  const map = d.audio !== '' ? ['-map', `0:${parseInt(d.audio)}`] : ['-map', '0:a:0?'];
  if (d.audioMode === 'copy') return [...map, '-c:a', 'copy'];
  if (d.audioMode === 'eac3') return [...map, '-c:a', 'eac3', '-b:a', '640k', '-ac', '6'];
  return [...map, '-c:a', 'aac', '-b:a', (d.ab || 192) + 'k', '-ac', '2'];
}

// ---------------- HLS-sessioner ----------------
const sessions = new Map();
const restarts = { n: 0, at: 0 };
const segExt = (s) => s.d.fmt === 'fmp4' ? 'm4s' : 'ts';
const segFile = (s, n) => path.join(s.dir, `seg_${String(n).padStart(5, '0')}.${segExt(s)}`);
const initFile = (s) => { try { const f = fs.readdirSync(s.dir).find(x => /^init_\d+\.mp4$/.test(x)); return f ? path.join(s.dir, f) : null; } catch { return null; } };
// Segment-muxern skriver direkt till slutligt filnamn (TS, och fMP4 vid omkodning); HLS-muxern (fMP4-remux) via temporärt namn
const directSegs = (d) => d.fmt === 'ts' || d.mode === 'transcode';
/** Omkodad fMP4: var moof börjar i segmentfilen (efter ftyp+moov), eller -1 om huvudet inte är färdigskrivet än */
export function fragStart(file) {
  let fd; try { fd = fs.openSync(file, 'r'); } catch { return -1; }
  try {
    const size = fs.fstatSync(fd).size, h = Buffer.alloc(8);
    for (let o = 0; o + 8 <= size;) {
      fs.readSync(fd, h, 0, 8, o);
      const len = h.readUInt32BE(0), type = h.toString('latin1', 4, 8);
      if (type !== 'ftyp' && type !== 'moov' && type !== 'free') return type === 'moof' || type === 'styp' || type === 'sidx' ? o : -1;
      if (len < 8 || o + len > size) return -1;
      o += len;
    }
    return -1;
  } finally { fs.closeSync(fd); }
}

// Remux efter spolning: bilden kopieras från nyckelbilden före -ss, men konverterat ljud (AC-3/DTS → AAC) klipptes
// exakt vid -ss – de första ~0,25 s av segmentet blev tysta och ljudet glappade mot föregående segment.
// Utan exakt sökning avkodas ljudet från samma ställe som bilden.
const REMUX_SEEK = ['-noaccurate_seek'];
// TS-remux: SPS/PPS framför varje nyckelbild. ffmpeg lägger dem annars bara framför IDR-bilder, och med öppen GOP
// (vanligt i riktiga filer) börjar segmenten på I-bilder som inte är IDR – segmentet gick då inte att avkoda för sig
// (EXT-X-INDEPENDENT-SEGMENTS), och inbyggda HLS-spelare (Safari, Chrome) tappade bilden.
const TS_INDEPENDENT = ['-bsf:v', 'h264_mp4toannexb,dump_extra=freq=keyframe'];
const STREAM_NICE = Math.max(0, Math.min(19, parseInt(process.env.STREAM_NICE ?? '3', 10) || 0));

function startFfmpeg(s, it, n) {
  stopProc(s);
  const d = s.d;
  const segs = segmentsOf(it, d);
  const t = segs[n].start;
  // HEVC/AV1-kodaren har slutat fungera (eller admin har valt bort den): H.264 i samma fMP4-session
  if (d.mode === 'transcode' && d.vc !== 'h264' && !encoderFor(d.vc)) fallbackH264(s, `${VC_LABEL[d.vc]} går inte att koda just nu`);
  // Från början utan inbränning: början av filen kan komma ur startcachen (ffmpeg läser då från stdin)
  const stack = isStack(it); // film i flera delar: delarna i följd (ffmpeg concat), aldrig startcachen
  const pipeIn = !stack && n === 0 && !d.burn && fastStart.input ? fastStart.input(it) : null;
  // Mitt i filen (fortsättning, spolning): sökbar adress på loopback ur samma cache (prestart.seekableInput) –
  // bara loopbackens http, och demuxern bestämd i förväg (Matroska/MP4/TS öppnar aldrig andra adresser)
  const seekIn = !stack && !pipeIn && n > 0 && !d.burn && fastStart.seekable ? fastStart.seekable(it, t) : null;
  const src = pipeIn ? 'pipe:0' : seekIn ? seekIn.url : stack ? concatFile(it, TRANSCODE) : it.path;
  const IN = seekIn ? ['-protocol_whitelist', 'http,tcp', '-seekable', '1', '-f', seekIn.format] : stack ? [...SAFE_IN, '-f', 'concat', '-safe', '0'] : SAFE_IN;
  let args, gpuRun = null, tmRun = null, encName = null;
  if (d.mode === 'remux' && d.fmt === 'fmp4') {
    // HEVC/HDR/Dolby Vision (och H.264 till Apple-appen, tag avc1) i fMP4: HLS-muxern med mycket kort hls_time delar på varje nyckelbild
    const next = segs[n + 1]?.start ?? it.duration;
    const ss = n > 0 ? t + Math.min(0.25, (next - t) / 2) : 0;
    args = ['-hide_banner', '-loglevel', 'error', '-nostdin', ...IN, ...(n > 0 ? ['-ss', ss.toFixed(6), ...REMUX_SEEK] : []), '-i', src,
      '-map', '0:v:0', ...audioArgs(d), ...comfortArgs(d, it, familyAf(s, it, ss)), '-c:v', 'copy', '-tag:v', d.tag || 'hvc1', '-sn', '-dn', '-strict', 'unofficial',
      '-output_ts_offset', ss.toFixed(6),
      '-f', 'hls', '-hls_time', '0.1', '-hls_list_size', '0', '-hls_segment_type', 'fmp4', '-hls_fmp4_init_filename', `init_${n}.mp4`,
      '-start_number', String(n), '-hls_flags', 'temp_file+independent_segments',
      // frag_discont: tfdt blir absolut tid även när ffmpeg startas mitt i filen (spolning)
      '-hls_segment_options', 'movflags=+frag_discont',
      '-hls_segment_filename', path.join(s.dir, 'seg_%05d.m4s'), path.join(s.dir, `ff_${n}.m3u8`)];
  } else if (d.mode === 'remux') {
    // Kopiera videoströmmen; dela exakt på förindexerade nyckelbilder
    // Sökning med kopierad video landar på nyckelbilden vars DTS ≤ ss. DTS ligger före PTS (B-bilder),
    // så sök en bit in i segmentet – men före nästa nyckelbild – för att landa exakt på rätt nyckelbild.
    const next = segs[n + 1]?.start ?? it.duration;
    const ss = n > 0 ? t + Math.min(0.25, (next - t) / 2) : 0;
    const times = segTimes(segs, n, ss);
    args = ['-hide_banner', '-loglevel', 'error', '-nostdin', ...IN, ...(n > 0 ? ['-ss', ss.toFixed(6), ...REMUX_SEEK] : []), '-i', src,
      '-map', '0:v:0', ...audioArgs(d), ...comfortArgs(d, it, familyAf(s, it, ss)), '-c:v', 'copy', ...TS_INDEPENDENT, '-sn', '-dn',
      '-output_ts_offset', ss.toFixed(6), '-muxdelay', '0', '-muxpreload', '0',
      '-f', 'segment', '-segment_format', 'mpegts', ...(times.length ? ['-segment_times', times.join(',')] : ['-segment_time', '999999']),
      '-segment_start_number', String(n), '-reset_timestamps', '0', path.join(s.dir, 'seg_%05d.ts')];
  } else {
    // Omkodning: segment-muxern delar exakt på de tvingade nyckelbilderna (extra nyckelbilder från kodaren,
    // t.ex. vid scenbyten i hårdvarukodare, ger inga extra segment – listan förblir deterministisk)
    const va = videoArgs(it, d, forcedKeys(segs.slice(n).map(x => x.start - t)));
    gpuRun = va.gpu || null; tmRun = va.tm || null;
    encName = d.vc !== 'h264' ? encoderFor(d.vc)?.name || null : null;
    const times = segTimes(segs, n, t);
    const fm = d.fmt === 'fmp4';
    args = ['-hide_banner', '-loglevel', 'error', '-nostdin', ...va.pre, ...(va.dec || hwDecode()), ...IN, ...(n > 0 ? ['-ss', String(t)] : []), '-i', src,
      ...va.filter, ...va.map, ...audioArgs(d), ...transcodeAudio(d, it, familyAf(s, it, n > 0 ? t : 0)), ...va.enc, '-sn', '-dn',
      // avoid_negative_ts: utan detta förskjuts hela körningen om något paket har negativ tid, och segmenten
      // från en omstart (spolning) skulle inte passa ihop med de första. Bilden har inga B-bilder och ljudet
      // börjar aldrig före 0 (transcodeAudio), så inget behöver förskjutas.
      '-output_ts_offset', String(t), '-muxdelay', '0', '-muxpreload', '0', '-avoid_negative_ts', 'disabled',
      ...(fm ? FMP4_SEG : ['-f', 'segment', '-segment_format', 'mpegts']), ...(times.length ? ['-segment_times', times.join(',')] : ['-segment_time', '999999']),
      '-segment_start_number', String(n), '-reset_timestamps', '0', path.join(s.dir, `seg_%05d.${fm ? 'm4s' : 'ts'}`)];
  }
  if (directSegs(d)) {
    // gamla filer framåt kan komma från en annan körning – skapa om dem för entydig klarsignal
    for (const f of fs.readdirSync(s.dir)) { const m = /^seg_(\d+)\.(ts|m4s)$/.exec(f); if (m && +m[1] >= n) fs.rmSync(path.join(s.dir, f), { force: true }); }
  }
  // -progress: ffmpeg skriver hur långt utdata kommit varje sekund – serverns hastighet (× realtid) i Statistik
  // och i diagnosen vid hack (hinner omkodningen med?)
  // boundToParent: ffmpeg dör med servern (setpriv --pdeathsig, util.js) – annars kodade den vidare efter en krasch
  const p = spawn(...boundToParent('ffmpeg', ['-progress', 'pipe:1', '-stats_period', '1', ...args]), { stdio: [pipeIn ? 'pipe' : 'ignore', 'pipe', 'pipe'], env: { ...process.env, SVT_LOG: '1' } });
  // Strömmens ffmpeg något under serverns egen prioritet (nice 3, bakgrundsjobben har 19): en omkodning som tar alla
  // kärnor trängde annars undan Node-tråden som skickar segmenten (händelseslingan stod still upp till 0,24 s)
  if (STREAM_NICE) { try { os.setPriority(p.pid, Math.min(19, os.getPriority(process.pid) + STREAM_NICE)); } catch {} }
  s.prog = { at: null, out: null, speed: null, t0: performance.now() / 1000, first: null, hw: d.mode === 'transcode' && HW !== 'none' ? HW : null };
  let pbuf = '';
  p.stdout?.on('data', (c) => {
    pbuf += c;
    let i;
    while ((i = pbuf.indexOf('\n')) >= 0) {
      const line = pbuf.slice(0, i); pbuf = pbuf.slice(i + 1);
      if (line.startsWith('out_time_us=')) noteProgress(s, p, +line.slice(12) / 1e6);
    }
    if (pbuf.length > 4096) pbuf = '';
  });
  if (pipeIn) {
    // Originalfilen ändrades eller gick inte att läsa: avbryt (nästa segment startar om från filen)
    pipeIn.on('error', (e) => { console.warn('[hls] startcachen:', e.message); p.kill('SIGKILL'); });
    p.stdin.on('error', () => {});
    pipeIn.pipe(p.stdin);
    p.on('exit', () => pipeIn.destroy()); p.on('error', () => pipeIn.destroy());
  }
  let err = '';
  p.on('error', (e) => {
    // ffmpeg saknas eller kunde inte startas – väntande förfrågningar ser !s.proc och svarar med fel
    console.warn(`[hls:${d.mode}] kunde inte starta ffmpeg:`, e.message);
    if (s.proc === p) { s.proc = null; s.done = false; }
  });
  p.stderr?.on('data', c => { err = (err + c).slice(-3000); });
  p.on('exit', (code, sig) => {
    if (s.proc === p) {
      if (code !== 0 && directSegs(d)) { const hi = highestFile(s); if (hi >= 0) fs.rmSync(segFile(s, hi), { force: true }); }
      s.proc = null; s.done = code === 0;
    }
    if (code && !sig) console.warn(`[hls:${d.mode}] ffmpeg avslutades`, code, err.trim());
    // Felen klassas efter orsak: kodarens egna meddelanden ("[hevc_nvenc @ …]") eller att den inte gick att öppna
    // stänger av HEVC/AV1-kodaren (H.264 i samma session) – inte hårdvaran eller GPU-kedjan
    if (code && !sig && encName && (err.includes(`[${encName} @`) || /Error while opening encoder|Error initializing output stream/.test(err))) {
      vEnc.failed.add(encName);
      console.warn(`[omkodning] ${encName} misslyckades – använder H.264 i stället. ${err.trim().split('\n').slice(-2).join(' ')}`);
      if (!s.proc) fallbackH264(s, `${encName} misslyckades`);
      return;
    }
    // Tonmappningen på grafikkortet fungerade inte: nästa start tar nästa väg (till sist processorn)
    if (code && !sig && tmRun) {
      gpuTm[tmRun] = false;
      console.warn(`[hårdvara] tonmappning på grafikkortet (${tmRun}) misslyckades – provar nästa väg. ${err.trim().split('\n').slice(-2).join(' ')}`);
      return;
    }
    // GPU-kedjan (skalning på grafikkortet) fungerade inte för den här filen/drivrutinen: nästa start använder
    // processorfiltren men behåller hårdvarukodningen – stäng inte av hårdvaran för det
    if (code && !sig && gpuRun) {
      if (gpuRun === 'cuda') gpuPipe.cuda = gpuPipe.cudaTm = false; else gpuPipe.vaapi = false;
      console.warn(`[hårdvara] skalning på grafikkortet (${gpuRun}) misslyckades – använder processorfilter. ${err.trim().split('\n').slice(-2).join(' ')}`);
      return;
    }
    // Hårdvaran fungerar inte: nästa start (spelaren väntar och servern försöker igen) använder processorn
    if (code && !sig && d.mode === 'transcode' && HW !== 'none' && HW_FAIL.test(err)) disableHw(err);
  });
  s.proc = p; s.paused = false; s.start = n; s.done = false; s.total = segs.length; s.segs = segs;
  if ((s.trimmed ?? -1) >= n) s.trimmed = n - 1; // spolat bakåt: segmenten därifrån skapas på nytt
}

// ffmpeg som ligger långt före uppspelningen pausas (SIGSTOP), annars kopieras en hel 4K-remux
// till disk på några minuter. Den återupptas när spelaren närmar sig eller ber om något som saknas.
// Omkodning ligger högst ~70 s före (som Plex standardbuffert på 60 s): processorn/grafikkortet arbetar inte i
// onödan med minuter som kanske aldrig ses (spolning, avbrott) och lämnar utrymme åt andra strömmar.
// Omkodningen fortsätter redan när den ligger mindre än AHEAD_TRANSCODE − 3 segment före (förut först under hälften,
// 36 s): kodaren står inte still i onödan och hinner bygga upp ett försprång i lätta scener som räcker genom tunga
// scener och stunder när processorn har annat att göra.
const AHEAD = 40, AHEAD_TRANSCODE = 15, RESUME_TRANSCODE = AHEAD_TRANSCODE - 3;
function resume(s) {
  if (s.paused && s.proc) { s.proc.kill('SIGCONT'); if (s.prog) s.prog.at = null; } // pausen räknas inte in i hastigheten
  s.paused = false;
}
/** ffmpegs -progress: utdatans tid → hastighet (× realtid, glidande medel) medan processen inte är pausad */
function noteProgress(s, p, out) {
  if (s.proc !== p || !Number.isFinite(out) || out < 0) return;
  const now = performance.now() / 1000, g = s.prog;
  if (g.first == null && out > 0) { g.first = now - g.t0; if (g.hw) slowStart(s, g.first, g.hw); }
  if (g.at != null && !s.paused && out > g.out && now - g.at < 5) {
    const inst = (out - g.out) / Math.max(0.05, now - g.at);
    g.speed = g.speed == null ? inst : g.speed * 0.7 + inst * 0.3;
  }
  g.at = now; g.out = out;
  // Försprånget prövas också här (ffmpeg rapporterar varje sekund), inte bara när ett segment begärs: försvann spelaren
  // direkt efter starten kodade ffmpeg annars i full fart tills städningen stoppade den efter 60 s (uppmätt: 84
  // segment, 107 MB). Bara paus – den fortsätter som förut när spelaren begär nästa segment (throttle). Förvärmningen
  // har sin egen gräns (WARM_AHEAD i warm), och en förstartad ström som ingen begärt något från än räknas från starten.
  // Aldrig medan en begäran väntar på ett segment (samma invariant som awaitSegment), och ett begärt segment före
  // körningens start (en gammal begäran efter en spolning) räknas från starten.
  if (!s.paused && !s.warm && !s.waiting) aheadPause(s, Math.max(s.reqN ?? s.start, s.start));
}
// Tiden från start till första kodade bilden. Grafikkortet startar normalt på under en sekund; flera sekunder i varje
// körning (sett: ~10 s med NVENC) betyder att drivrutinen initieras på nytt varje gång (NVIDIA utan persistence mode)
// eller att enheten är upptagen – spelare med kort tidsgräns (Media3: 8 s) ger då upp och startar om. Loggas högst var 10:e minut.
let slowStartAt = 0;
export const hwStartStats = { last: null, slow: 0 };
function slowStart(s, sec, hw) {
  hwStartStats.last = Math.round(sec * 10) / 10;
  if (sec < SLOW_START) return;
  hwStartStats.slow++;
  if (Date.now() - slowStartAt < 600e3) return;
  slowStartAt = Date.now();
  console.warn(`[hårdvara] ${s.title || ''}: omkodningen (${hw}) tog ${sec.toFixed(1)} s innan första bilden var kodad – `
    + (hw === 'nvenc' ? 'NVIDIA-drivrutinen startas troligen om för varje omkodning. Slå på persistence mode på Unraid-värden (nvidia-smi -pm 1, t.ex. i ett användarskript vid start) och kontrollera att inget annat använder kortet.'
      : 'grafikkortet svarar långsamt (upptaget eller strömsparläge).'));
}
// Segment långt bakom uppspelningen tas bort – annars hamnar en hel film i omkodningsmappen
// (ofta /tmp = RAM i Unraid). Spolar man tillbaka skapas de igen.
const BEHIND = 30;
function trimBehind(s, n) {
  const upto = n - BEHIND;
  if (upto <= (s.trimmed ?? -1)) return;
  for (let k = Math.max(0, (s.trimmed ?? -1) + 1); k <= upto; k++) fs.rmSync(segFile(s, k), { force: true });
  s.trimmed = upto;
}
const aheadMax = (s) => s.d.mode === 'transcode' ? AHEAD_TRANSCODE : AHEAD;
/** Pausa ffmpeg (SIGSTOP) om den ligger mer än gränsen före segment n. Ger försprånget. */
function aheadPause(s, n) {
  if (!s.proc || !Number.isInteger(n)) return null;
  const ahead = highestFile(s) - n;
  if (!s.paused && ahead > aheadMax(s)) { s.proc.kill('SIGSTOP'); s.paused = true; }
  return ahead;
}
function throttle(s, n) {
  trimBehind(s, n);
  if (!s.proc) return;
  const ahead = aheadPause(s, n);
  if (s.paused && ahead < (s.d.mode === 'transcode' ? RESUME_TRANSCODE : aheadMax(s) / 2)) resume(s);
}
function stopProc(s) {
  s.paused = false;
  if (!s.proc) return;
  s.proc.kill('SIGKILL'); s.proc = null;
  // segment-muxern skriver direkt till slutligt filnamn – radera det senaste (ev. halvfärdiga) segmentet
  if (directSegs(s.d)) { const hi = highestFile(s); if (hi >= 0) fs.rmSync(segFile(s, hi), { force: true }); }
}
/**
 * HEVC/AV1 fungerade inte: sessionen fortsätter med H.264 (fortfarande fMP4, samma spellista). Har spelaren redan
 * hämtat HEVC/AV1-initsegmentet passar de nya segmenten inte – webbspelaren laddar då om med H.264 (se video.js).
 */
function fallbackH264(s, why) {
  if (s.d.vc === 'h264') return;
  console.warn(`[omkodning] ${s.title || ''}: ${why} – byter till H.264${s.initServed ? ' (spelaren har redan initsegmentet och måste ladda om)' : ''}`);
  s.d.vc = 'h264'; s.d.tag = ''; s.init = null;
  try { for (const f of fs.readdirSync(s.dir)) if (/^seg_\d+\.m4s$/.test(f)) fs.rmSync(path.join(s.dir, f), { force: true }); } catch {}
}
// Högsta sammanhängande segmentet från s.start. Senaste kända värdet sparas så att varje anrop
// bara behöver kontrollera några få filer i stället för alla segment sedan start.
function highestFile(s) {
  // Segment bakom uppspelningen kan redan vara borttagna (trimBehind) – räkna från det första som finns kvar
  const from = Math.max(s.start, (s.trimmed ?? -1) + 1);
  let k = from;
  if (s.hi != null && s.hi >= from && fs.existsSync(segFile(s, s.hi))) k = s.hi;
  while (k >= 0 && fs.existsSync(segFile(s, k))) k++;
  s.hi = k - 1 >= from ? k - 1 : null;
  return k > from ? k - 1 : Math.max(from - 1, s.start - 1);
}
// Ett segment är klart när filen finns och (remux) ffmpeg gått vidare till nästa fil eller slutat.
// Halvfärdiga filer raderas alltid när en remux-process stoppas eller kraschar.
function complete(s, n) {
  if (!fs.existsSync(segFile(s, n))) return false;
  // HLS-muxern (fMP4) skriver till temporärt namn och byter namn när segmentet är klart; segment-muxern (TS) skriver direkt
  return !directSegs(s.d) || !s.proc || n < s.start || fs.existsSync(segFile(s, n + 1));
}

// Gränser för samtidiga omkodningar (skydd mot överbelastning)
export function limits() {
  // Utan inställning: efter grafikkort, kärnor och minne (envcheck.js – en Raspberry Pi klarar inte fyra samtidiga)
  return { global: +getSetting('max_transcodes', process.env.MAX_TRANSCODES || autoMaxTranscodes({ hw: HW })), user: +getSetting('max_transcodes_user', process.env.MAX_TRANSCODES_USER || 2) };
}
// Används sessionen just nu? Någon väntar på ett segment, eller ett segment hämtades nyss. En sådan stoppas aldrig för att
// ge plats åt en ny ström: förut stoppade profilens tredje spelare den äldsta, som startade om sin ffmpeg och stoppade
// nästa – spelarna turades om tills alla fick "ffmpeg misslyckades" (bot-fel 55). Nu får den nya strömmen 503 i stället.
export const BUSY_MS = 20000;
const busy = (x, t = Date.now()) => x.waiting > 0 || (!!x.reqAt && t - x.reqAt < BUSY_MS);
/** Stoppar profilens äldsta lediga sessioner tills färre än lim återstår. false = alla som är kvar används just nu. */
function makeRoom(list, lim) {
  const t = Date.now();
  while (list.length >= lim) {
    const i = list.findIndex(x => !busy(x, t));
    if (i < 0) return false;
    capacityStop(list.splice(i, 1)[0]);
  }
  return true;
}
/** Stopp för att ge plats. En session som ingen hämtat något från (förstartad vid /playback, spelaren valde annat) tas
 *  bort direkt med sin mapp – förut låg mapparna kvar i 15 minuter (bot-fel 58). */
function capacityStop(x) {
  x.capStopped = Date.now();
  stopProc(x);
  if (!x.reqAt && !x.waiting && !x.warm && sessions.get(x.key) === x) { sessions.delete(x.key); rmLater(x.dir); }
}
/** Svar när en ny ström inte får plats: profilens tak eller serverns */
function capacityFail(res, s) {
  return s.capFull === 'user'
    ? fail(res, 503, 'Ditt konto spelar redan så många omkodade filmer samtidigt som det får – stoppa någon av dem och försök igen')
    : fail(res, 503, 'Servern har för många samtidiga omkodningar just nu – försök igen strax eller välj Original');
}
function ensureCapacity(s, userId) {
  s.capFull = '';
  if (s.d.mode !== 'transcode') {
    // Remux kostar lite CPU men läser disk – begränsa ändå (4 per användare, 16 totalt)
    const rem = [...sessions.values()].filter(x => x !== s && x.proc && x.d.mode === 'remux');
    const mineR = rem.filter(x => x.key.startsWith(userId + '-')).sort((a, b) => a.last - b.last);
    if (!makeRoom(mineR, 4)) { s.capFull = 'user'; return false; }
    if ([...sessions.values()].filter(x => x !== s && x.proc && x.d.mode === 'remux').length < 16) return true;
    s.capFull = 'global'; return false;
  }
  const lim = limits();
  // ABR: spelaren har bytt kvalitetssteg i samma uppspelning (samma pid) – det gamla steget behövs inte längre.
  // Steg som någon fortfarande väntar på lämnas kvar (annars kan två steg turas om att stoppa varandra).
  for (const x of sessions.values()) {
    // Även en remux med samma pid: AVPlayer valde SDR-varianten bredvid en HDR-remux (sdrAltVariant)
    if (x !== s && x.proc && (x.d.mode === 'transcode' || x.d.mode === 'remux') && s.d.pid && x.d.pid === s.d.pid && x.user === s.user && x.item === s.item && !x.waiting) stopProc(x);
  }
  const active = [...sessions.values()].filter(x => x !== s && x.proc && x.d.mode === 'transcode');
  // Användarens äldsta omkodningar stoppas först (t.ex. vid byte av kvalitet eller enhet)
  const mine = active.filter(x => x.key.startsWith(userId + '-')).sort((a, b) => a.last - b.last);
  if (!makeRoom(mine, lim.user)) { s.capFull = 'user'; return false; }
  if ([...sessions.values()].filter(x => x !== s && x.proc && x.d.mode === 'transcode').length < lim.global) return true;
  s.capFull = 'global'; return false;
}

/** Sessionens parametrar och nyckel för en strömadress (samma adress = samma session) */
function keyFor(it, query, userId) {
  const d = normParams(readParams(query));
  if (d.mode === 'remux' && !remuxBounds(it, d.fmt)) { d.mode = 'transcode'; normParams(d); }
  // Påtvingat familjefilter: klienten kan inte välja bort tystnaden genom att ta bort ff=1, välja am=copy eller audio=''
  // (volymfiltret kräver omkodat ljud och ett valt spår)
  if (!d.ff && familyForce?.(userId, it, d.audio)) {
    d.ff = true;
    if (d.audioMode === 'copy') d.audioMode = 'aac';
    if (d.audio === '') { const a = streamsOf(it).filter(x => x.type === 'audio'); const def = a.find(x => x.default) || a[0]; if (def) d.audio = String(def.index); }
  } else if (d.ff && d.audioMode === 'copy') d.audioMode = 'aac';
  const key = `${userId}-${it.id}-${d.mode}-${d.fmt}-${d.tag}-${d.vc}-${d.q}-${d.audio}-${d.audioMode}-${d.burn}-${d.tonemap ? 1 : 0}${d.night ? '-n' : ''}${d.dialog ? '-dl' : ''}${d.ff ? '-ff' : ''}${d.h1 ? '-h1' : ''}${d.pid ? '-' + d.pid : ''}${d.hs ? '-hs' + d.hs : ''}`;
  return { d, key };
}
function sessionFor(it, query, userId) {
  const { d, key } = keyFor(it, query, userId);
  let s = sessions.get(key);
  if (!s) {
    // Diagnos: en ny session för samma titel och profil medan en annan ännu inte levererat något första segment =
    // spelaren gav upp (tidsgräns) och startade om – omkodningen börjar då om från noll och filmen kommer aldrig igång
    const t = Date.now();
    // En förvärmd ström som inte passade (annat ljudspår, annan kvalitet): den nya tar över
    for (const x of [...sessions.values()]) if (x.user === userId && x.item === it.id && x.warm) dropWarm(x);
    const prev = [...sessions.values()].find(x => x.user === userId && x.item === it.id && !x.firstLogged && t - x.created < 60e3);
    // Ett ABR-steg som förstartades vid /playback men som spelaren aldrig bad om (ingen reqAt, samma pid): spelaren
    // valde ett annat steg från början – den gav inte upp
    if (prev && d.mode === 'transcode' && !(d.pid && prev.d.pid === d.pid && !prev.reqAt)) {
      restarts.n++;
      if (t - restarts.at > 60e3) {
        restarts.at = t;
        console.warn(`[hls] ${it.title}: ny omkodning ${((t - prev.created) / 1000).toFixed(1)} s efter förra innan något segment hunnit levereras (${prev.d.q}/${prev.d.vc} → ${d.q}/${d.vc}${prev.d.pid !== d.pid ? ', ny uppspelning' : ''}) – spelaren gav troligen upp i väntan på första segmentet`);
      }
    }
    s = { key, d, dir: path.join(TRANSCODE, key), proc: null, start: -1, done: false, total: 0, last: Date.now(), user: userId, item: it.id, waiting: 0,
      created: Date.now(), title: it.title, slowLogged: false, firstLogged: false };
    fs.mkdirSync(s.dir, { recursive: true });
    sessions.set(key, s);
  }
  s.last = Date.now();
  return s;
}

/** Startar ffmpeg direkt när uppspelningen begärs, så att första segmentet är på väg medan spelaren
 *  hämtar spellistorna (sparar några rundresor innan bilden kommer). */
// Upprepade förstarter: profilen har redan en förstartad ström av titeln som ingen hämtat från, och frågar /playback
// igen. Högst PREWARM_MAX sådana per profil inom PREWARM_WINDOW ms. Varje förstart startar ffmpeg (spawn tar tiotals ms
// av händelseslingan); en klient som frågade /playback om och om igen fick förut en ny ffmpeg och en ny sessionsmapp
// varje gång (bot-fel 58). Utan förstart startar strömmen ändå när spelaren hämtar första segmentet. Vanlig uppspelning
// och spolning (den förra strömmen har hämtats från) räknas inte.
export const PREWARM_MAX = 4, PREWARM_WINDOW = 10000;
const prewarms = new Map(); // userId → tider (ms)
function prewarmAllowed(userId, t = Date.now()) {
  const list = (prewarms.get(userId) || []).filter(x => t - x < PREWARM_WINDOW);
  if (list.length >= PREWARM_MAX) { prewarms.set(userId, list); return false; }
  list.push(t);
  if (prewarms.size > 1000) prewarms.clear();
  prewarms.set(userId, list);
  return true;
}
export function prewarm(it, query, userId, start = 0, { limit = true } = {}) {
  try {
    if (!it.duration) return;
    const key = keyFor(it, query, userId).key, had = sessions.get(key);
    if (had?.proc) return;
    const repeat = [...sessions.values()].some(x => x.key !== key && x.user === userId && x.item === it.id && x.proc && !x.reqAt && !x.waiting && !x.warm);
    if (limit && !had && repeat && !prewarmAllowed(userId)) return;
    const s = sessionFor(it, query, userId);
    const segs = segmentsOf(it, s.d);
    let n = 0;
    while (n + 1 < segs.length && segs[n + 1].start <= start) n++;
    if (ensureCapacity(s, userId)) startFfmpeg(s, it, n);
    // Ingen plats: den nya, tomma sessionen behövs inte förrän spelaren frågar (då skapas den igen)
    else if (!had && !s.reqAt && !s.waiting && sessions.get(s.key) === s) { sessions.delete(s.key); rmLater(s.dir); }
  } catch (e) { console.warn('[hls] förstart:', e.message); }
}

// ---------------- förvärmning innan klicket ----------------
// Pekaren eller fokus på en Spela-knapp (/playback?warm=1): ffmpeg startas redan då, så att första segmentet är
// klart när uppspelningen begärs. Strömmen pausas efter WARM_AHEAD segment och tas bort om ingen tar över den inom
// WARM_TTL. En förvärmning i taget per profil, och ingen omkodning förvärms medan en annan omkodning pågår – utom
// profilens egen ström som snart är slut (webbspelaren förvärmer nästa avsnitt medan eftertexterna går, se endsSoon).
export const WARM_TTL = 20000, WARM_AHEAD = 2, WARM_END = 120;
function dropWarm(s) {
  s.warm = 0;
  stopProc(s);
  if (sessions.get(s.key) === s) { sessions.delete(s.key); rmLater(s.dir); }
}
/** Profilens egen omkodning där uppspelningen är inne på de sista WARM_END sekunderna: den kodar högst det som är
 *  kvar av avsnittet (oftast redan klart eller pausad, AHEAD_TRANSCODE segment före) och stoppas när nästa startar */
function endsSoon(x, userId) {
  const at = x.segs?.[x.reqN], last = x.segs?.at(-1);
  return x.user === userId && !!at && !!last && last.start + last.dur - at.start <= WARM_END;
}
export function warm(it, query, userId, start = 0) {
  const { d, key } = keyFor(it, query, userId);
  // Samma titel och val förvärms redan (webbspelaren frågar igen medan nedräkningen går): behåll strömmen och dess
  // segment, och ge den ny livslängd. query får den förvärmda strömmens pid, så att uppspelningen tar över just den.
  const sig = key.replace(`-${d.pid}`, '');
  const same = d.pid && [...sessions.values()].find(x => x.user === userId && x.warm && x.item === it.id && x.d.pid && x.key.replace(`-${x.d.pid}`, '') === sig);
  if (same) { same.warm = Date.now(); query.set?.('pid', same.d.pid); return true; }
  for (const x of [...sessions.values()]) if (x.user === userId && x.warm) dropWarm(x);
  if (sessions.has(key) || !it.duration) return false;
  if (d.mode === 'transcode') {
    const tc = [...sessions.values()].filter(x => x.proc && !x.warm && x.d.mode === 'transcode');
    // Någon tittar på en omkodad ström just nu (segment hämtade senaste halvminuten): låt den ha processorn
    if (tc.some(x => Date.now() - (x.reqAt || 0) < 30000 && !endsSoon(x, userId))) return false;
    // Bara om det finns plats under taken – förvärmningen stoppar aldrig en annan ström (ensureCapacity gör det)
    const lim = limits();
    if (tc.length >= lim.global || tc.filter(x => x.user === userId).length >= lim.user) return false;
  }
  prewarm(it, query, userId, start, { limit: false }); // förvärmningen har en egen gräns (warmAllowed, routes/playback.js)
  const s = sessions.get(key);
  if (!s) return false;
  if (!s.proc) { dropWarm(s); return false; }
  s.warm = Date.now();
  const n0 = s.start;
  const tick = setInterval(() => {
    if (!s.warm) return clearInterval(tick);
    if (Date.now() - s.warm > WARM_TTL) { clearInterval(tick); dropWarm(s); return; }
    if (s.proc && !s.paused && highestFile(s) - n0 >= WARM_AHEAD) { s.proc.kill('SIGSTOP'); s.paused = true; }
  }, 100);
  tick.unref();
  return true;
}
/** Uppspelningen begärs med samma val som förvärmningen: strömmen tas över (true) – annars finns den inte kvar */
export function claimWarm(it, query, userId) {
  const s = sessions.get(keyFor(it, query, userId).key);
  if (!s?.warm) return false;
  s.warm = 0; s.warmed = true;
  s.created = s.last = Date.now();
  resume(s);
  return true;
}

// fMP4-initsegment (moov). Identiskt för alla körningar i samma session.
export async function serveInit(req, res, it, query, userId) {
  if (wasDropped(query, userId)) return fail(res, 409, 'Uppspelningen har startats om på ett annat ställe');
  const s = sessionFor(it, query, userId);
  noteRoot(s, req);
  if (s.d.fmt !== 'fmp4') return fail(res, 404, 'Inget initsegment');
  const t0 = Date.now();
  // Remux (HLS-muxern): initfilen är färdigskriven när första mediasegmentet finns.
  // Omkodning (segment-muxern): ftyp+moov i början av vilket segment som helst – samma i alla körningar.
  const tc = s.d.mode === 'transcode';
  const ready = tc ? () => !!(s.init ||= transcodeInit(s))
    : () => { const f = initFile(s); return f && fs.statSync(f).size > 0 && fs.readdirSync(s.dir).some(x => /^seg_\d+\.m4s$/.test(x)); };
  let starts = 0;
  resume(s);
  // Någon väntar på initsegmentet: sessionen används (busy i ensureCapacity) – en annan ström får inte stoppa den och ta
  // bort dess mapp medan spelaren startar (två startande strömmar turades annars om att stoppa varandra)
  s.waiting++;
  try {
    while (!ready()) {
      if (!s.proc) {
        if (stoppedSince(s, t0)) return fail(res, 409, 'Uppspelningen stoppades');
        // ffmpeg som dör direkt (trasig fil) ska inte startas om var 100:e ms
        // Stoppad för att ge plats åt en annan ström: inget ffmpeg-fel
        if (++starts > 3) return s.capStopped >= t0 ? capacityFail(res, s) : ffmpegFailed(res, it);
        if (!ensureCapacity(s, userId)) return capacityFail(res, s);
        startFfmpeg(s, it, 0);
      }
      if (Date.now() - t0 > (tc ? 90000 : 30000) || req.destroyed) return fail(res, 504, 'Initsegmentet blev inte klart');
      s.last = Date.now();
      await dirChange(s, 100);
    }
  } finally { s.waiting--; }
  let buf;
  if (tc) { buf = Buffer.from(s.init); s.initServed = true; }
  else try { buf = fs.readFileSync(initFile(s)); } catch { return fail(res, 404, 'Segmentet försvann – försök igen'); }
  if ((!tc || s.d.tag) && s.d.tag !== 'avc1') buf = hevcTag(buf, s.d.tag || 'hvc1');
  res.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': buf.length, 'Cache-Control': 'no-store' });
  res.end(req.method === 'HEAD' ? undefined : buf);
}

/** Initsegmentet (ftyp+moov) ur första färdiga segmentfilen i en omkodningssession, eller null */
function transcodeInit(s) {
  let files; try { files = fs.readdirSync(s.dir).filter(x => /^seg_\d+\.m4s$/.test(x)).sort(); } catch { return null; }
  for (const f of files) {
    const file = path.join(s.dir, f), end = fragStart(file);
    if (end <= 0) continue;
    try {
      const fd = fs.openSync(file, 'r'), b = Buffer.alloc(end);
      try { fs.readSync(fd, b, 0, end, 0); } finally { fs.closeSync(fd); }
      return b;
    } catch {}
  }
  return null;
}

// ffmpeg 5.1:s mov-muxer känner inte till dvh1 och skriver då hev1, som Apple inte spelar. Sätt provpostens
// typ till önskad tagg och markera parameteruppsättningarna i hvcC som kompletta (krävs för hvc1/dvh1 –
// ffmpeg lägger alltid VPS/SPS/PPS där vid kopiering). Rör bara HEVC-poster; övrigt lämnas orört.
// Markeringen görs även när ffmpeg redan skrivit rätt tagg: vid kopiering behåller ffmpeg källans hvcC, och från
// Matroska (de flesta HEVC-filer) är parameteruppsättningarna där inte markerade som kompletta.
export function hevcTag(buf, tag) {
  const HEVC = ['hev1', 'hvc1', 'dvh1', 'dvhe'];
  for (let o = buf.indexOf('stsd'); o >= 4; o = buf.indexOf('stsd', o + 4)) {
    const e = o + 12; // 4 typ + 4 version/flaggor + 4 antal → första postens storlek
    if (e + 8 > buf.length) break;
    const type = buf.toString('latin1', e + 4, e + 8);
    if (!HEVC.includes(type)) continue;
    const end = Math.min(buf.length, e + buf.readUInt32BE(e));
    buf.write(tag, e + 4, 'latin1');
    // hvcC ligger efter VisualSampleEntry (78 byte) – leta efter den inom posten
    const h = buf.indexOf('hvcC', e + 8);
    if (h < 0 || h + 27 > end) continue;
    const c = h + 4; // början på HEVCDecoderConfigurationRecord
    let q = c + 23;
    for (let i = 0, n = buf[c + 22]; i < n && q + 3 <= end; i++) {
      buf[q] |= 0x80;
      const cnt = buf.readUInt16BE(q + 1); q += 3;
      for (let j = 0; j < cnt && q + 2 <= end; j++) q += 2 + buf.readUInt16BE(q);
    }
  }
  return buf;
}

// pace: (sekunder video) => Promise<boolean> för profiler med skärmtid (server/pace.js take), annars null
export async function serveSegment(req, res, it, n, query, userId, pace = null) {
  if (wasDropped(query, userId)) return fail(res, 409, 'Uppspelningen har startats om på ett annat ställe');
  const s = sessionFor(it, query, userId);
  const d = s.d;
  const total = segmentsOf(it, d).length;
  s.total = total;
  if (!(Number.isInteger(n) && n >= 0 && n < total)) return fail(res, 404, 'Segment finns inte');
  let waitMs = 0;
  s.reqN = n; s.reqAt = Date.now(); s.ip = clientIp(req); // ip: vilken enhet som hämtar (stopUserSessions)
  noteRoot(s, req);
  if (!complete(s, n)) {
    s.waiting++;
    const w0 = Date.now();
    try { const r = await awaitSegment(req, res, it, s, n, userId); if (r !== true) return; }
    finally { s.waiting--; }
    // Diagnos: spelaren fick vänta på ett segment mitt i uppspelningen = servern hinner inte med
    waitMs = Date.now() - w0;
    const waited = waitMs / 1000;
    // Väntan längre än segmentets längd efter starten = spelarens buffert krymper (Statistik, orsak vid hack)
    if (s.firstLogged) { s.waits = (s.waits || 0) + 1; if (waitMs > (s.maxWait || 0)) s.maxWait = waitMs; s.lastWait = { n, ms: waitMs, at: Date.now(), dur: segmentsOf(it, d)[n].dur }; }
    if (s.firstLogged && waited > 4 && !s.slowLogged) {
      s.slowLogged = true;
      console.warn(`[hls] ${s.title}: väntade ${waited.toFixed(1)} s på segment ${n} (${d.mode}) – ${d.mode === 'transcode' ? `omkodningen (${HW === 'none' ? 'processor' : HW}) är långsammare än uppspelningen` : 'disken eller nätverket hinner inte med'}`);
    }
  }
  if (!s.firstLogged) {
    s.firstLogged = true;
    console.log(`[hls] ${s.title}: första segmentet klart ${((Date.now() - s.created) / 1000).toFixed(1)} s efter start${s.warmed ? ' (förvärmd)' : ''} (${d.mode}${d.mode === 'transcode' ? ', ' + (HW === 'none' ? 'processor' : HW) : ''})`);
  }
  // Takt för profiler med skärmtid: segmentet kostar sin längd ur profilens hink (väntar annars). Avbröt spelaren
  // under tiden skickas inget; tog tiden slut stängs svaret.
  if (pace && req.method !== 'HEAD' && !await pace(segmentsOf(it, d)[n].dur)) { if (!res.headersSent && !res.destroyed) res.destroy(); return; }
  throttle(s, n);
  const file = segFile(s, n);
  const ready = d.mode === 'transcode' ? readyHeader(s) : null;
  if (d.mode === 'transcode' && d.fmt === 'fmp4') {
    // Bara moof+mdat – ftyp+moov skickas en gång som initsegment
    s.init ||= transcodeInit(s);
    const at = fragStart(file);
    if (at < 0) return fail(res, 404, 'Segmentet försvann – försök igen');
    return sendSegment(req, res, file, 'video/iso.segment', at, waitMs, ready);
  }
  // ra=<sekunder in i segmentet>: spelaren börjar avkoda här (start, fortsättning, spolning, återhämtning) – se tslead.js
  const ra = query.get('ra');
  if (ra != null && d.mode === 'remux' && d.fmt === 'ts') return sendRandomAccess(req, res, file, waitMs, Math.max(0, Math.min(600, parseFloat(ra) || 0)));
  sendSegment(req, res, file, d.fmt === 'fmp4' ? 'video/iso.segment' : 'video/mp2t', 0, waitMs, ready);
}
/** De färdiga segmenten [från, till] i körningen (från ffmpegs start eller det första som inte städats bort), eller null */
function readySegs(s) {
  const lo = Math.max(s.start, (s.trimmed ?? -1) + 1), hi = highestFile(s);
  return lo >= 0 && hi >= lo ? [lo, hi] : null;
}
/** X-Seg-Ready: samma som readySegs, som rubrik på segmentsvaret */
function readyHeader(s) {
  const r = readySegs(s);
  return r ? { 'X-Seg-Ready': `${r[0]}-${r[1]}` } : null;
}
/**
 * Vad servern har klart och kodar just nu för en uppspelning (pid) – för spelare som inte ser svarshuvudena (Expo).
 * Utan sidoeffekter: skapar ingen session, startar ingen ffmpeg, väcker ingen pausad och förlänger inte sessionens
 * liv (s.last och reqAt rörs inte). Samma segment som X-Seg-Ready, plus tiderna i sekunder.
 * Bara användarens egen session av titeln med just det pid (flera kvalitetssteg: det som kodar, annars det senaste).
 */
export function readyInfo(itemId, userId, pid) {
  const none = { mode: null, from: null, to: null, encoding: false, segs: null };
  if (!pid || dropped.has(`${userId}:${pid}`)) return none;
  let s = null;
  for (const x of sessions.values()) {
    if (x.user !== userId || x.item !== itemId || x.d.pid !== pid) continue;
    if (!s || (!!x.proc > !!s.proc) || (!!x.proc === !!s.proc && (x.reqAt || 0) > (s.reqAt || 0))) s = x;
  }
  if (!s) return none;
  const encoding = !!s.proc;
  if (s.d.mode !== 'transcode') return { ...none, mode: s.d.mode, encoding };
  const r = readySegs(s), segs = s.segs;
  if (!r || !segs?.[r[0]] || !segs[r[1]]) return { ...none, mode: s.d.mode, encoding };
  const sec = (x) => Math.round(x * 1000) / 1000;
  return { mode: s.d.mode, from: sec(segs[r[0]].start), to: sec(segs[r[1]].start + segs[r[1]].dur), encoding, segs: r };
}
/** TS-remux utan de bilder i början som behöver föregående segment (öppen GOP). Går något fel skickas filen som den är. */
async function sendRandomAccess(req, res, file, waitMs, upTo) {
  let buf;
  try { buf = dropLeading(await fs.promises.readFile(file), upTo); } catch { return sendSegment(req, res, file, 'video/mp2t', 0, waitMs); }
  res.writeHead(200, { 'Content-Type': 'video/mp2t', 'Content-Length': buf.length, 'Cache-Control': 'no-store', 'X-Seg-Wait': String(waitMs) });
  res.end(req.method === 'HEAD' ? undefined : buf);
}
/** Väntar tills en fil skapas eller tas bort i sessionsmappen (newFile) eller något ändras där, högst ms. Segmentet
 *  räknas som klart när ffmpeg öppnar nästa fil – med bara en fast väntan (50 ms) skickades det i snitt 25 ms för sent.
 *  fs.watch kan sakna stöd eller missa en händelse (nätverksmontering): då gäller tidsgränsen som förut. */
function dirChange(s, ms, newFile = false) {
  return new Promise((ok) => {
    let w = null;
    const done = () => { clearTimeout(t); if (w) { try { w.close(); } catch {} w = null; } ok(); };
    const t = setTimeout(done, ms);
    try { w = fs.watch(s.dir, { persistent: false }, (ev) => { if (!newFile || ev === 'rename') done(); }); w.on('error', done); } catch {}
  });
}
/** Väntar tills segment n är klart (startar ffmpeg vid behov). Allt annat än true = ett felsvar har skickats. */
async function awaitSegment(req, res, it, s, n, userId) {
  {
    resume(s);
    const hi = s.proc ? highestFile(s) : -1;
    const covered = s.proc && n >= s.start && n <= Math.max(hi, s.start) + 4;
    let starts = 0;
    if (!covered) {
      if (!ensureCapacity(s, userId)) return capacityFail(res, s);
      startFfmpeg(s, it, n); starts++;
    }
    const t0 = Date.now();
    // Avbruten begäran först: hls.js avbryter segmentet den väntar på när man spolar förbi det. Blev segmentet klart
    // under tiden skickades det förut ändå, och throttle() räknade försprånget från det gamla segmentet och pausade
    // omkodningen som just startats om vid spolningens mål – ingen väckte den (uppspelningsvakten fastnade på 200 s)
    while (req.destroyed || !complete(s, n)) {
      if (Date.now() - t0 > 90000 || req.destroyed) return fail(res, 504, 'Omkodningen hann inte med');
      // Långsam omkodning (4K-tonmappning): städningen får inte döda ffmpeg medan någon väntar
      s.last = Date.now();
      // Någon väntar på ett segment: ffmpeg får inte stå pausad. En annan begäran (ett äldre segment som blev klart)
      // kan ha pausat den efter att den här började vänta
      if (s.paused) resume(s);
      if (!s.proc && !complete(s, n)) {
        if (stoppedSince(s, t0)) return fail(res, 409, 'Uppspelningen stoppades');
        if (++starts > 3) return s.capStopped >= t0 ? capacityFail(res, s) : ffmpegFailed(res, it);
        if (!ensureCapacity(s, userId)) return capacityFail(res, s);
        startFfmpeg(s, it, n);
      }
      // Väck direkt när ffmpeg skapar nästa fil (= segmentet är klart), annars efter högst 50 ms
      await dirChange(s, 50, true);
    }
  }
  return true;
}
// X-Seg-Wait: hur länge servern väntade på att segmentet skulle bli klart (ms) – spelarens Statistik skiljer på
// omkodningens väntan och nätets överföring. Alltid Content-Length (spelarens bandbreddsmätning och keep-alive)
// och aldrig komprimering (segmenten är redan komprimerade).
// X-Seg-Ready (omkodning): segmenten "från-till" som är klara i den pågående körningen – webbspelaren spolar då dit
// som vanligt i stället för att starta om strömmen vid spolningens mål (video.js, seekRestart i hlsconfig.js).
function sendSegment(req, res, file, type, from = 0, waitMs = 0, extra = null) {
  let st; try { st = fs.statSync(file); } catch { return fail(res, 404, 'Segmentet försvann – försök igen'); }
  const size = Math.max(0, st.size - from);
  res.writeHead(200, { 'Content-Type': type, 'Content-Length': size, 'Cache-Control': 'no-store', 'X-Seg-Wait': String(waitMs), ...extra });
  if (req.method === 'HEAD' || !size) return res.end();
  pipeline(fs.createReadStream(file, { start: from }), res, () => {});
}

/** Sessionsmappen döps om direkt (en ny session med samma nyckel får en tom mapp) och raderas sedan i bakgrunden */
function rmLater(dir) {
  const gone = `${dir}.gone-${crypto.randomBytes(3).toString('hex')}`;
  try { fs.renameSync(dir, gone); } catch { return fs.rm(dir, { recursive: true, force: true }, () => {}); }
  fs.rm(gone, { recursive: true, force: true }, () => {});
}
/**
 * Tar bort mappar som rmLater döpt om (*.gone-*) men inte hunnit radera – vid avstängningen: servern avslutas innan
 * raderingen i bakgrunden är klar, och mapparna låg annars kvar på disken tills servern startade igen (då töms mappen,
 * se början av filen). Högst budgetMs; ger antalet som inte hann tas bort.
 */
export function removeGone(budgetMs = 1500, dir = TRANSCODE) {
  const end = Date.now() + budgetMs;
  let names, left = 0;
  try { names = fs.readdirSync(dir); } catch { return 0; }
  for (const f of names) {
    if (!/\.gone-[0-9a-f]+$/.test(f)) continue;
    if (Date.now() > end) { left++; continue; }
    try { fs.rmSync(path.join(dir, f), { recursive: true, force: true, maxRetries: 2 }); } catch { left++; }
  }
  return left;
}
// Städa: döda inaktiva ffmpeg efter 60 s, radera cache efter 15 min
setInterval(() => {
  for (const [k, s] of sessions) {
    const idle = Date.now() - s.last;
    if (idle > 60000 && s.proc) stopProc(s);
    // Asynkront: en mapp med hundratals segment tog ~0,1 s att radera synkront – då stod alla strömmar still
    if (idle > 900000) { rmLater(s.dir); sessions.delete(k); }
  }
  for (const [k, at] of dropped) if (Date.now() - at > 900000) dropped.delete(k);
}, 15000).unref();

/** Stoppar användarens sessioner av titeln. Med pid bara den uppspelningen (t.ex. webbspelaren som stängs
 *  medan Chromecast fortsätter med en egen session); utan pid alla (appar och adminens stopp). */
/** gone: sidan som spelade har stängts (webbspelarens stopp vid pagehide) – uppspelningen (pid) används aldrig igen */
// Stopp utan pid (apparna): en session som en annan enhet hämtat segment från så här nyligen rörs inte. Samma tid som
// städningen stoppar en ffmpeg som ingen hämtar från (60 s) – efter det sköts den ändå av städningen.
const OTHER_DEVICE_MS = 60000;
/** Stoppa användarens sessioner av titeln. pid: bara den uppspelningen. Utan pid alla, utom de som en annan adress än
 *  ip (den som stoppar) hämtat segment från inom OTHER_DEVICE_MS – två enheter med samma profil som ser samma titel. */
export function stopUserSessions(itemId, userId, pid = '', { gone = false, ip = '' } = {}) {
  const other = (s) => !pid && ip && s.ip && s.ip !== ip && Date.now() - (s.reqAt || 0) < OTHER_DEVICE_MS;
  for (const [, s] of sessions) if (s.key.startsWith(`${userId}-${itemId}-`) && (!pid || s.d.pid === pid) && !other(s)) { s.stoppedAt = Date.now(); stopProc(s); }
  // En begäran från den stängda sidan som kommer fram efter stoppet (fliken stängdes medan ett segment hämtades) ska
  // inte starta en ny ffmpeg, som annars kodade vidare tills städningen efter 60 s
  if (pid && gone) noteDropped(userId, pid);
}
/** Spelaren har startat om uppspelningen på ett annat ställe (spolning i en omkodning, /playback med prev=pid): den
 *  förra strömmen behövs inte. ffmpeg stoppas direkt (annars kodade den vidare upp till 90 s före och tog processorn
 *  från starten vid spolningens mål) och segmenten tas bort. Bara användarens egen uppspelning med just det pid. */
export function dropPlayback(itemIds, userId, pid) {
  if (!pid) return 0;
  let n = 0;
  for (const [k, s] of [...sessions]) {
    if (s.user !== userId || !itemIds.includes(s.item) || s.d.pid !== pid) continue;
    s.stoppedAt = Date.now(); s.warm = 0; stopProc(s);
    sessions.delete(k); rmLater(s.dir); n++;
  }
  // En begäran till den gamla strömmen som kommer fram efteråt ska inte starta en ny ffmpeg för den
  noteDropped(userId, pid);
  return n;
}
// Inloggningarna (auth.js noteRoot) som hämtat från omkodningen. När alla har loggats ut eller tagits bort stoppas ffmpeg
// direkt (endSessions) – deras förfrågningar nekas ändå, men omkodningen gick annars vidare tills städningen.
onSessionsEnded((gone) => {
  for (const s of sessions.values()) {
    if (!rootsGone(s, gone)) continue;
    s.stoppedAt = Date.now(); s.warm = 0; stopProc(s);
  }
});
const dropped = new Map(); // "användare:pid" → när uppspelningen startades om på ett annat ställe eller stoppades
function noteDropped(userId, pid) {
  if (dropped.size > 1000) dropped.clear();
  dropped.set(`${userId}:${pid}`, Date.now());
}
const wasDropped = (query, userId) => { const pid = query.get('pid'); return !!pid && dropped.has(`${userId}:${pid}`); };
// Stoppad medan begäran väntade (spelaren stängdes; avbrottet av begäran kan komma fram efter /stop): starta inte om
// ffmpeg för den – den kodade annars vidare tills städningen och tog processorn från nästa uppspelning
const stoppedSince = (s, t0) => (s.stoppedAt || 0) >= t0;
export const activeTranscodes = () => [...sessions.values()].filter(s => s.proc).map(s => s.d.mode);
/** Någon hämtar en HLS-ström just nu (segment de senaste 20 s) – bakgrundsjobben väntar (jobs.watching) */
export const streamingNow = (ms = 20000) => { const t = Date.now() - ms; for (const s of sessions.values()) if ((s.reqAt || 0) > t) return true; return false; };
/**
 * Strömningens läge för spelarens Statistik och diagnosen vid hack: hastighet (× realtid), försprång, väntan på
 * segment. Bara användarens egen session av titeln (med pid den uppspelningen). null = ingen HLS-session.
 */
export function sessionStats(itemId, userId, pid = '') {
  let s = null;
  for (const x of sessions.values()) {
    if (x.user !== userId || x.item !== itemId || (pid && x.d.pid !== pid)) continue;
    if (!s || (x.reqAt || 0) > (s.reqAt || 0)) s = x;
  }
  if (!s) return null;
  const hi = highestFile(s), n = s.reqN ?? -1;
  let ahead = 0;
  if (s.segs?.length && hi >= 0 && n >= 0 && hi >= n) ahead = (s.segs[hi]?.start ?? 0) + (s.segs[hi]?.dur ?? 0) - (s.segs[n]?.start ?? 0);
  const speed = s.prog?.speed != null ? Math.round(s.prog.speed * 100) / 100 : null;
  const doneAll = !s.proc && s.done;
  return {
    mode: s.d.mode, fmt: s.d.fmt, vcodec: s.d.mode === 'transcode' ? s.d.vc : null, quality: s.d.q, tonemap: !!s.d.tonemap,
    encoder: s.d.mode !== 'transcode' ? 'copy' : s.d.vc !== 'h264' ? encoderFor(s.d.vc)?.name || null : HW === 'none' ? 'libx264' : HW,
    hw: HW, running: !!s.proc, throttled: !!s.paused, done: doneAll, speed, ahead: Math.round(ahead),
    // Hinner servern med? Klar, pausad för att den ligger långt före, eller snabbare än realtid
    keepingUp: doneAll || !!s.paused || ahead >= 30 || (speed != null && speed >= 1.05),
    waits: s.waits || 0, maxWait: s.maxWait || 0, lastWait: s.lastWait || null, segment: n, segments: s.total || 0
  };
}
jobs.addSource(() => [...sessions.values()].filter(s => s.proc && !s.paused).map(s => ({
  id: 'hls-' + s.key, kind: s.d.mode === 'transcode' ? 'transcode' : 'remux',
  title: `${s.d.mode === 'transcode' ? 'Omkodar' : 'Remuxar'} ${s.title || ''}`.trim(),
  detail: s.d.mode === 'transcode' ? `${s.d.q && s.d.q !== 'orig' ? s.d.q + 'p · ' : ''}${s.d.vc !== 'h264' ? VC_LABEL[s.d.vc] + ' · ' + (encoderFor(s.d.vc)?.name || '') : HW === 'none' ? 'processor' : HW}${s.d.tonemap ? ' · HDR→SDR' : ''}` : 'utan omkodning',
  done: Math.max(0, highestFile(s) + 1), total: s.total || null })));
// Diskövervakning: antal HLS-sessioner och rensning av inaktiva när omkodningsdisken är nästan full
export const sessionCount = () => sessions.size;
export function purgeIdle(idleMs) {
  let n = 0;
  for (const [k, s] of sessions) {
    if (Date.now() - s.last <= idleMs) continue;
    stopProc(s); rmLater(s.dir); sessions.delete(k); n++;
  }
  return n;
}
export const hwMode = HW;

/** Kodare för live-TV och efterbearbetning av inspelningar (avflätning + valfri skalning, hårdvara om möjligt) */
export function liveEncoder({ deinterlace = true, maxHeight = null, bitrate = null } = {}) {
  const sw = [];
  if (deinterlace) sw.push('yadif=mode=0:deint=interlaced');
  if (maxHeight) sw.push(`scale=-2:'min(${maxHeight},ih)'`);
  const rate = (fallback) => bitrate ? ['-b:v', bitrate + 'k', '-maxrate', bitrate + 'k', '-bufsize', bitrate * 2 + 'k'] : fallback;
  let post, enc;
  if (HW === 'vaapi') { post = ['format=nv12', 'hwupload']; enc = ['-c:v', 'h264_vaapi', ...rate(['-qp', '23'])]; }
  else if (HW === 'nvenc') { post = ['format=yuv420p']; enc = ['-c:v', 'h264_nvenc', '-preset', 'p4', ...rate(['-cq', '23'])]; }
  else if (HW === 'qsv') { post = ['format=nv12']; enc = ['-c:v', 'h264_qsv', ...rate(['-global_quality', '23'])]; }
  else { post = ['format=yuv420p']; enc = ['-c:v', 'libx264', '-preset', process.env.X264_PRESET || 'veryfast', ...rate(['-crf', '22']), '-profile:v', 'high']; }
  return { pre: HW === 'vaapi' ? ['-vaapi_device', VAAPI_DEV] : [], vf: ['-vf', [...sw, ...post].join(',')], enc };
}

// För tester
export const _segs = { trimBehind, highestFile, videoArgs, transcodeInit, fallbackH264, dirChange };
export const _slots = { subSlot, kfAcquire, kfRelease, kf: () => ({ active: kfActive, waiting: kfWait.length }), listDir, liveSubs, sessions };
/** Bara för testerna: kapacitetsgränserna (test/stream-capacity.test.js) */
export const _capacity = { ensureCapacity, capacityFail, prewarmAllowed, reset: () => prewarms.clear() };
