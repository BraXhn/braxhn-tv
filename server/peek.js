// Förhandsvisning av filen vid matchningen (Administration → Omatchade titlar / Osäkra matchningar, dialogen "Matcha"):
// en stillbild eller ett kort klipp ur filen (tyst tills någon slår på ljudet), en bit in där det brukar synas vilken film det är. Det här är
// ingen uppspelning: inget registreras i Spelas nu, statistiken, historiken eller Fortsätt titta (activity.js, progress),
// och kontots gräns för samtidiga strömmar påverkas inte. Klippet görs av ffmpeg i låg upplösning och stoppas så fort
// webbläsaren stänger anslutningen (förhandsvisningen stängs eller hoppar vidare).
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { get } from './db.js';
import { lowPriority, fail } from './util.js';

export const CLIP_SECONDS = 20;   // klippets längd
export const MAX_RUNNING = 3;     // samtidiga förhandsvisningar (en administratör som klickar fort)
const running = new Set();

/** Filen som visas: filmens fil, för en serie det första avsnittet (vanliga säsonger före specialavsnitt) */
export function peekSource(it) {
  if (!it) return null;
  if (it.kind === 'movie' || it.kind === 'episode') return it.path ? { path: it.path, duration: +it.duration || 0 } : null;
  if (it.kind !== 'show') return null;
  const ep = get(`SELECT path, duration FROM items WHERE parent_id=? AND kind='episode' AND path IS NOT NULL
    ORDER BY (season IS NULL OR season=0), season, episode LIMIT 1`, it.id);
  return ep ? { path: ep.path, duration: +ep.duration || 0 } : null;
}

/** Var i filen (sekunder): p = procent av längden (0–95, standard 10). Okänd längd: p × 6 s (10 % ≈ en minut in). */
export function peekAt(duration, p) {
  const pct = Math.max(0, Math.min(95, Number.isFinite(+p) && p !== '' && p != null ? +p : 10));
  const t = duration > 0 ? duration * pct / 100 : pct * 6;
  return Math.max(0, Math.round(t * 10) / 10);
}

/** ffmpeg-argument: klipp (fragmenterad MP4, H.264 360p och första ljudspåret i AAC – webben spelar det tyst tills någon
 *  slår på ljudet) eller en JPEG-bild (270p). Undertexter och övriga spår följer aldrig med. */
export function peekArgs(file, t, kind = 'clip') {
  const head = ['-hide_banner', '-loglevel', 'error', '-nostdin', '-ss', String(t), '-i', file, '-map', '0:v:0', '-sn', '-dn'];
  if (kind === 'frame') return [...head, '-an', '-frames:v', '1', '-vf', 'scale=-2:270', '-c:v', 'mjpeg', '-q:v', '5', '-f', 'image2', 'pipe:1'];
  return [...head, '-map', '0:a:0?', '-t', String(CLIP_SECONDS), '-vf', 'scale=-2:360,fps=25', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '30',
    '-pix_fmt', 'yuv420p', '-g', '50', '-c:a', 'aac', '-b:a', '96k', '-ac', '2',
    '-movflags', 'frag_keyframe+empty_moov+default_base_moof', '-f', 'mp4', 'pipe:1'];
}

/** Skicka förhandsvisningen. kind: 'clip' (video/mp4) eller 'frame' (image/jpeg). Returnerar ett fel ({ code, error }) eller null. */
export function servePeek(req, res, src, t, kind = 'clip') {
  if (!src?.path) return { code: 404, error: 'Titeln har ingen fil att visa' };
  try { if (!fs.statSync(src.path).isFile()) throw new Error(); } catch { return { code: 404, error: 'Filen finns inte längre – skanna biblioteket igen' }; }
  if (running.size >= MAX_RUNNING) return { code: 429, error: 'Vänta tills förra förhandsvisningen har laddats och försök igen' };
  let p;
  try { p = lowPriority(spawn('ffmpeg', peekArgs(src.path, t, kind), { stdio: ['ignore', 'pipe', 'ignore'] })); }
  catch { return { code: 500, error: 'Förhandsvisningen kunde inte startas (ffmpeg saknas)' }; }
  running.add(p);
  const stop = () => { running.delete(p); if (p.exitCode == null && !p.killed) { try { p.kill('SIGKILL'); } catch {} } };
  p.on('error', stop); p.on('close', () => running.delete(p));
  // Förhandsvisningen stängs i webben (eller hoppar vidare): stoppa ffmpeg direkt
  res.on('close', stop);
  if (kind === 'frame') {
    const parts = [];
    p.stdout.on('data', d => parts.push(d));
    p.on('close', () => {
      const img = Buffer.concat(parts);
      if (res.writableEnded || res.destroyed) return;
      if (!img.length) return fail(res, 404, 'Ingen bild på den platsen i filen');
      res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=600', 'Content-Length': img.length });
      res.end(img);
    });
    return null;
  }
  res.writeHead(200, { 'Content-Type': 'video/mp4', 'Cache-Control': 'no-store', 'X-Peek-At': String(t) });
  p.stdout.pipe(res);
  return null;
}

export const runningPeeks = () => running.size;
