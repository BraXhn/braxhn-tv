// Mina kanaler: enskilda kanaler som administratören lägger till med namn och strömadress (t.ex. en .m3u8-adress), i
// stället för en hel M3U-lista. Källan är en vanlig IPTV-källa (tuners kind 'm3u', iptv_sources.type 'manual') och
// kanalerna ligger i iptv_manual. sources.js loadChannels läser tabellen som om den vore en lista, så kanalerna går
// genom samma syncChannels/afterSync som andra – favoriter, dölja, åldersgräns per grupp, guide-id, inspelning,
// reservström och apparna fungerar som för andra kanaler, och Uppdatera tar aldrig bort dem.
//
// Adressen: bara http/https (inga lokala filer). Värden räknas som betrodd eftersom administratören skrivit in den, som
// listans adress för en M3U-källa (net.js); omdirigeringar och HLS-segment till andra värdar kontrolleras av strömvakten
// som för alla IPTV-kanaler. Vid tillägg provas strömmen kort med ffprobe genom vakten; går den inte att läsa får
// administratören ett svenskt fel och kan spara ändå (force).
import { spawn } from 'node:child_process';
import { all, get, run, tx, now } from '../db.js';
import { policyOf, ffGuard, ffHeaders, maskUrl } from './net.js';
import { sourceRow, ctxOf, altKey } from './sources.js';

const live = () => import('../livetv.js');
export const MANUAL_NAME = 'Mina kanaler';
const err = (msg, status = 400, extra = {}) => Object.assign(new Error(msg), { status, ...extra });

/** Strömadressen: bara http(s) med en värd. Ger den rensade adressen eller kastar ett fel som säger vad man ska göra. */
export function streamUrl(v) {
  const u = String(v ?? '').trim();
  if (!u) throw err('Skriv in strömadressen');
  if (/^file:/i.test(u) || u.startsWith('/') || /^[a-z]:\\/i.test(u)) throw err('Ange en http- eller https-adress till strömmen. Lokala filer går inte att använda här.');
  if (!/^https?:\/\//i.test(u)) throw err('Strömadressen ska börja med http:// eller https://');
  if (u.length > 2000 || /\s/.test(u)) throw err('Strömadressen är inte giltig – kontrollera att hela adressen kom med');
  let url;
  try { url = new URL(u); } catch { throw err('Strömadressen är inte giltig – kontrollera att hela adressen kom med'); }
  if (!url.hostname) throw err('Strömadressen är inte giltig – kontrollera att hela adressen kom med');
  return u;
}
const logoUrl = (v) => {
  const u = String(v ?? '').trim();
  if (u && !/^https?:\/\/\S{3,1990}$/i.test(u)) throw err('Loggan ska vara en http- eller https-adress till en bild');
  return u || null;
};
const text = (v, max) => { const s = String(v ?? '').trim().slice(0, max); return s || null; };

/** Källan Mina kanaler (tuner-id), eller null. create: skapas om den saknas (4 samtidiga strömmar, kan ändras). */
export function manualSource({ create = false } = {}) {
  const r = get("SELECT t.id FROM tuners t JOIN iptv_sources s ON s.tuner_id=t.id WHERE t.kind='m3u' AND s.type='manual' ORDER BY t.id LIMIT 1");
  if (r || !create) return r?.id ?? null;
  return tx(() => {
    const id = Number(run("INSERT INTO tuners(kind,name,url,tuner_count) VALUES('m3u',?,'',4)", MANUAL_NAME).lastInsertRowid);
    run("INSERT INTO iptv_sources(tuner_id,type,refresh_hours,allow_lan,vod,list_epg) VALUES(?,'manual',24,1,0,0)", id);
    return id;
  });
}

/**
 * Kort kontroll av strömmen med ffprobe (genom strömvakten). null = strömmen går att läsa (video eller ljud), annars
 * { code: 'unreachable'|'notvideo', error }. Finns inte ffprobe hoppas kontrollen över (null).
 */
export function probeStream(url, { pol, headers = {}, timeoutMs = 12000 } = {}) {
  return new Promise((resolve) => {
    let g, p;
    try {
      g = ffGuard(url, pol);
      p = spawn('ffprobe', ['-v', 'error', '-protocol_whitelist', 'http,https,tcp,tls,crypto,hls,httpproxy', ...g.args, ...ffHeaders(headers),
        '-rw_timeout', '8000000', '-analyzeduration', '4000000', '-probesize', '4000000', '-show_entries', 'stream=codec_type', '-of', 'csv=p=0', url],
      { stdio: ['ignore', 'pipe', 'pipe'], env: g.env });
    } catch (e) { g?.release(); return resolve({ code: 'unreachable', error: unreachable(e.message) }); }
    let out = '', errText = '', killed = false;
    p.stdout.on('data', d => { out += d; });
    p.stderr.on('data', d => { errText = (errText + d).slice(-2000); });
    const timer = setTimeout(() => { killed = true; p.kill('SIGKILL'); }, timeoutMs);
    p.on('error', (e) => { clearTimeout(timer); g.release(); resolve(e.code === 'ENOENT' ? null : { code: 'unreachable', error: unreachable(e.message) }); });
    p.on('close', () => {
      clearTimeout(timer); g.release();
      if (/\b(video|audio)\b/.test(out)) return resolve(null);
      if (killed || /Server returned|Connection refused|timed out|timeout|resolve|Name or service|No route|Network is unreachable|Connection reset|Input\/output error|End of file|Proxy/i.test(errText))
        return resolve({ code: 'unreachable', error: unreachable(errText) });
      resolve({ code: 'notvideo', error: 'Det är inte en videoström. Kontrollera att adressen går till själva strömmen (till exempel en .m3u8-adress) och inte till en webbsida.' });
    });
  });
}
function unreachable(detail) {
  const code = /Server returned (\d{3})/i.exec(String(detail || ''))?.[1];
  return `Adressen svarar inte${code ? ` (fel ${code})` : ''}. Kontrollera adressen och att strömmen sänder just nu.`;
}

/** Kontroll med källans rubriker (User-Agent/Referer) och policy. Adressens värd är betrodd (administratören skrev in den). */
async function check(url, tunerId) {
  const r = tunerId ? sourceRow(tunerId) : null;
  const c = r ? ctxOf(r) : { headers: {}, lan: true };
  return probeStream(url, { pol: policyOf([url], c.lan), headers: c.headers });
}
const checked = async (url, tunerId, force) => {
  if (force === true) return;
  const bad = await check(url, tunerId);
  if (bad) throw err(bad.error, 422, { code: 'stream_check', check: bad.code });
};
/** Guiden i bakgrunden när en kanal fått ett guide-id (Uppdatera TV-guiden gör samma sak) */
const guideLater = (id) => { live().then(L => L.refreshGuide(id)).then(() => import('../dvr.js')).then(d => d.applyRules?.()).catch(() => {}); };

/** Ny kanal: { name, url, logo?, group?, number?, epgId?, force? }. Ger { id, channelId, sourceId }. */
export async function addManual(b) {
  const name = text(b.name, 120); if (!name) throw err('Skriv in ett namn på kanalen');
  const url = streamUrl(b.url), logo = logoUrl(b.logo), group = text(b.group, 120), number = text(b.number, 12), epg = text(b.epgId, 200);
  let sid = manualSource();
  if (sid && get('SELECT 1 FROM iptv_manual WHERE tuner_id=? AND url=?', sid, url)) throw err('Kanalen finns redan i Mina kanaler', 409);
  await checked(url, sid, b.force);
  sid ||= manualSource({ create: true });
  const id = Number(run('INSERT INTO iptv_manual(tuner_id,name,url,logo,group_name,number,epg_id,added) VALUES(?,?,?,?,?,?,?,?)', sid, name, url, logo, group, number, epg, now()).lastInsertRowid);
  await (await live()).refreshTuner(sid, { guide: false });
  if (epg || get('SELECT 1 FROM iptv_guides WHERE enabled=1 LIMIT 1') || get('SELECT epg_url FROM tuners WHERE id=?', sid)?.epg_url) guideLater(sid);
  return { id, channelId: get('SELECT id FROM channels WHERE tuner_id=? AND stream_url=?', sid, url)?.id ?? null, sourceId: sid };
}

/** Ändra en kanal (bara fälten som skickas). Ny adress provas som vid tillägg. */
export async function updateManual(id, b) {
  const m = get('SELECT * FROM iptv_manual WHERE id=?', id);
  if (!m) throw err('Kanalen finns inte', 404);
  const v = { name: m.name, url: m.url, logo: m.logo, group_name: m.group_name, number: m.number, epg_id: m.epg_id };
  if (b.name !== undefined) { v.name = text(b.name, 120); if (!v.name) throw err('Skriv in ett namn på kanalen'); }
  if (b.url !== undefined && String(b.url).trim() !== '') v.url = streamUrl(b.url);
  if (b.logo !== undefined) v.logo = logoUrl(b.logo);
  if (b.group !== undefined) v.group_name = text(b.group, 120);
  if (b.number !== undefined) v.number = text(b.number, 12);
  if (b.epgId !== undefined) v.epg_id = text(b.epgId, 200);
  const moved = v.url !== m.url;
  if (moved) {
    if (get('SELECT 1 FROM iptv_manual WHERE tuner_id=? AND url=? AND id!=?', m.tuner_id, v.url, id)) throw err('Kanalen finns redan i Mina kanaler', 409);
    await checked(v.url, m.tuner_id, b.force);
  }
  const ch = get('SELECT id FROM channels WHERE tuner_id=? AND stream_url=?', m.tuner_id, m.url);
  tx(() => {
    run('UPDATE iptv_manual SET name=?, url=?, logo=?, group_name=?, number=?, epg_id=? WHERE id=?', v.name, v.url, v.logo, v.group_name, v.number, v.epg_id, id);
    if (ch) {
      // Kanalraden ändras direkt (samma id: favoriter, inspelningar och påminnelser finns kvar). Det som ändras här
      // gäller före ändringar som gjorts under IPTV → Kanaler (de tas bort för fälten).
      run('UPDATE channels SET name=?, stream_url=?, logo=?, group_name=?, number=?, epg_id=?, sort=? WHERE id=?', v.name, v.url, v.logo, v.group_name, v.number, v.epg_id,
        parseFloat(v.number) || null, ch.id);
      run('UPDATE channel_ext SET name_o=NULL, number_o=NULL, group_o=NULL, logo_o=NULL, alt_key=? WHERE channel_id=?', altKey(v.epg_id, v.name), ch.id);
    }
  });
  const L = await live();
  if (ch && moved) { L.stopChannel(ch.id); L.forgetCodec?.(ch.id); }
  await L.refreshTuner(m.tuner_id, { guide: false });
  if (v.epg_id !== m.epg_id || v.name !== m.name) guideLater(m.tuner_id);
}

/** Ta bort en kanal. Var det den sista tas källan Mina kanaler bort också. */
export async function removeManual(id) {
  const m = get('SELECT * FROM iptv_manual WHERE id=?', id);
  if (!m) throw err('Kanalen finns inte', 404);
  run('DELETE FROM iptv_manual WHERE id=?', id);
  const L = await live();
  const ch = get('SELECT id FROM channels WHERE tuner_id=? AND stream_url=?', m.tuner_id, m.url);
  if (ch) L.stopChannel(ch.id);
  if (!get('SELECT 1 FROM iptv_manual WHERE tuner_id=? LIMIT 1', m.tuner_id)) { run('DELETE FROM tuners WHERE id=?', m.tuner_id); return { sourceRemoved: true }; }
  await L.refreshTuner(m.tuner_id, { guide: false });
  return { sourceRemoved: false };
}

/** Kanalerna i Mina kanaler för administrationen. Strömadresser med lösenord eller token i visas maskerade (masked). */
export function listManual() {
  const sid = manualSource();
  if (!sid) return { sourceId: null, channels: [] };
  return { sourceId: sid, channels: all(`SELECT m.*, c.id AS cid, c.hidden, (SELECT COUNT(*) FROM programs p WHERE p.channel_id=c.id) AS programs
      FROM iptv_manual m LEFT JOIN channels c ON c.tuner_id=m.tuner_id AND c.stream_url=m.url WHERE m.tuner_id=? ORDER BY COALESCE(CAST(m.number AS REAL), 1e9), m.id`, sid)
    .map(r => { const masked = maskUrl(r.url);
      return { id: r.id, channelId: r.cid ?? null, name: r.name, url: masked, masked: masked !== r.url, logo: r.logo || '', group: r.group_name || '', number: r.number || '',
        epgId: r.epg_id || '', hidden: !!r.hidden, programs: r.programs || 0 }; }) };
}
