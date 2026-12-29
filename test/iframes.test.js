// Förhandsbilder i Apples egen tidslinje: I-frame-spellistan (server/iframes.js) ur förhandsbilderna för spolning.
// Mastern får #EXT-X-I-FRAME-STREAM-INF först när filen är kontrollerad; spellistan pekar med BYTERANGE på giltiga
// fragment (moof+mdat, en nyckelbild på rätt tid), och BANDWIDTH/CODECS stämmer med filen. Avstängt med IFRAME_PLAYLIST=0.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { execFileSync, spawnSync } from 'node:child_process';

const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'bxtv-iframes-'));
const MEDIA = path.join(ROOT, 'media');
process.env.CONFIG_DIR = path.join(ROOT, 'config');
process.env.TRANSCODE_DIR = path.join(ROOT, 'tc');
process.env.MEDIA_ROOT = MEDIA;
process.env.WATCH_FILES = '0';
process.env.HWACCEL = 'none';
// Förhandsbilderna görs av testet (tp.generate), inte av bakgrundsjobbet efter skanningen
process.env.TRICKPLAY = '0';
fs.mkdirSync(path.join(MEDIA, 'Filmer'), { recursive: true });
const FILM = path.join(MEDIA, 'Filmer', 'Bildspel (2020).mkv');
if (hasFfmpeg) execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=24', '-f', 'lavfi', '-i', 'sine=frequency=300', '-t', '95',
  '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '48', '-pix_fmt', 'yuv420p', '-c:a', 'ac3', FILM]);

const D = await import('../server/db.js');
const sc = await import('../server/scanner.js');
const auth = await import('../server/auth.js');
const app = await import('../server/app.js');
const st = await import('../server/stream.js');
const tp = await import('../server/trickplay.js');
const ifr = await import('../server/iframes.js');
const srv = http.createServer(app.handle);
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const B = `http://127.0.0.1:${srv.address().port}`;
after(() => { st.purgeIdle(-1); srv.close(); fs.rmSync(ROOT, { recursive: true, force: true }); });
const t = (name, fn) => test(name, { skip: !hasFfmpeg && 'ffmpeg saknas' }, fn);

test('inställningen: på som standard för TS-strömmar, 0 = av, alla (eller hdr) = även fMP4 och HDR', () => {
  assert.equal(ifr.setting({}), '1');
  assert.equal(ifr.setting({ IFRAME_PLAYLIST: '0' }), '0');
  assert.equal(ifr.setting({ IFRAME_PLAYLIST: 'HDR' }), 'alla');
  assert.equal(ifr.setting({ IFRAME_PLAYLIST: 'alla' }), 'alla');
  assert.equal(ifr.setting({ IFRAME_PLAYLIST: 'ja' }), '1');
  assert.equal(ifr.wanted(false, {}), true);
  assert.equal(ifr.wanted(true, {}), false);
  assert.equal(ifr.wanted(true, { IFRAME_PLAYLIST: 'hdr' }), true);
  assert.equal(ifr.wanted(true, { IFRAME_PLAYLIST: 'alla' }), true);
  assert.equal(ifr.wanted(false, { IFRAME_PLAYLIST: '0' }), false);
});

test('genomgången av fMP4 avvisar annat än en bild per fragment', () => {
  for (const b of [null, Buffer.alloc(0), Buffer.from('inte en mp4-fil alls'), Buffer.alloc(64)]) assert.equal(ifr.parseFmp4(b), null);
  assert.equal(ifr.avcCodecs(Buffer.from('....avcC\x01\x4d\x40\x1e', 'latin1')), 'avc1.4d401e');
  assert.equal(ifr.avcCodecs(Buffer.from('ingen')), null);
  // Tiderna: längden till nästa bild, den sista till filmens slut; bilder efter slutet tas bort
  const p = { initLen: 100, frags: [{ off: 100, len: 800, t: 0 }, { off: 900, len: 1600, t: 10 }, { off: 2500, len: 900, t: 20 }, { off: 3400, len: 500, t: 30 }] };
  const e = ifr.entriesOf(p, 25);
  assert.deepEqual(e.entries.map(x => [x.t, x.dur]), [[0, 10], [10, 10], [20, 5]]);
  assert.equal(e.bw, Math.ceil(Math.max(800 * 8 / 10, 1600 * 8 / 10, 900 * 8 / 5) * 1.1));
  assert.equal(e.avg, Math.ceil((800 + 1600 + 900) * 8 / 25 * 1.1));
  assert.equal(ifr.entriesOf({ frags: [{ off: 0, len: 1, t: 0 }, { off: 1, len: 1, t: 0 }] }, 30), null, 'tiderna måste öka');
  assert.equal(ifr.entriesOf({ frags: [{ off: 0, len: 1, t: 4 }] }, 30), null, 'första bilden vid början');
  const pl = ifr.playlist({ initLen: 100, ...e }, 'iframes.mp4?t=x');
  assert.match(pl, /^#EXTM3U\n#EXT-X-VERSION:7\n#EXT-X-TARGETDURATION:10\n/);
  assert.match(pl, /\n#EXT-X-I-FRAMES-ONLY\n/);
  assert.match(pl, /\n#EXT-X-MAP:URI="iframes\.mp4\?t=x",BYTERANGE="100@0"\n/);
  assert.match(pl, /\n#EXTINF:10\.000,\n#EXT-X-BYTERANGE:800@100\niframes\.mp4\?t=x\n/);
  assert.match(pl, /\n#EXTINF:5\.000,\n#EXT-X-BYTERANGE:900@2500\niframes\.mp4\?t=x\n#EXT-X-ENDLIST\n$/);
  assert.equal(ifr.masterLine({ ...e, w: 240, h: 136, codecs: 'avc1.4d400c' }, 'iframes.m3u8?t=x'),
    `#EXT-X-I-FRAME-STREAM-INF:BANDWIDTH=${e.bw},AVERAGE-BANDWIDTH=${e.avg},RESOLUTION=240x136,CODECS="avc1.4d400c",URI="iframes.m3u8?t=x"\n`);
});

let it, tok;
const A = () => ({ authorization: 'Bearer ' + tok });
const iframeInf = (m) => /#EXT-X-I-FRAME-STREAM-INF:([^\n]*)/.exec(m)?.[1] ?? null;
const attr = (s, k) => new RegExp(`(?:^|,)${k}=("[^"]*"|[^,]*)`).exec(s)?.[1]?.replace(/"/g, '');
async function playback(q) {
  const pb = await (await fetch(`${B}/api/items/${it.id}/playback?${q}`, { headers: A() })).json();
  const url = new URL(pb.url, B);
  return { pb, url, master: await (await fetch(url, { headers: A() })).text() };
}
const APP = 'c=mp4&v=h264,hevc&a=aac,ac3,eac3&avp=1&fmp4=1';

t('Apple-appen: mastern får I-frame-spellistan när förhandsbilderna är gjorda och kontrollerade', async () => {
  const U = Number(D.run('INSERT INTO users(name,pass,is_admin,created) VALUES(?,?,1,0)', 'anna', await auth.hashPw('I-frame-2026!')).lastInsertRowid);
  tok = auth.createSession(U, 'app');
  const LIB = Number(D.run("INSERT INTO libraries(name,type,path) VALUES('Filmer','movie',?)", path.join(MEDIA, 'Filmer')).lastInsertRowid);
  await sc.scan(LIB);
  it = D.get('SELECT * FROM items WHERE path=?', FILM);
  assert.ok(it?.duration > 90);
  await st.computeKeyframes(it);
  // Utan förhandsbilder: ingen variant, och inget att göra
  let P = await playback(APP + '&force=hls');
  assert.equal(P.pb.mode, 'remux');
  assert.equal(P.url.searchParams.get('ifr'), '1');
  assert.equal(iframeInf(P.master), null);
  assert.equal(ifr.ensure(it), false);
  await tp.generate(it);
  // Första uppspelningen: filen görs i bakgrunden, mastern listar den inte än
  P = await playback(APP + '&force=hls');
  assert.equal(iframeInf(P.master), null);
  await ifr.idle();
  const idx = ifr.ready(it);
  assert.ok(idx, 'I-frame-filen gjord och kontrollerad');
  assert.equal(idx.entries.length, Math.ceil(it.duration / 10), 'en bild var 10:e sekund');
  P = await playback(APP + '&force=hls');
  const inf = iframeInf(P.master);
  assert.ok(inf, 'nästa uppspelning: I-frame-varianten i mastern');
  assert.equal(+attr(inf, 'BANDWIDTH'), idx.bw);
  assert.equal(+attr(inf, 'AVERAGE-BANDWIDTH'), idx.avg);
  assert.match(attr(inf, 'CODECS'), /^avc1\.4d[0-9a-f]{4}$/, 'H.264 Main');
  const tile = tp.info(it);
  assert.equal(attr(inf, 'RESOLUTION'), `${tile.w}x${tile.h}`);
  assert.ok(P.master.indexOf('#EXT-X-STREAM-INF') < P.master.indexOf('#EXT-X-I-FRAME-STREAM-INF'), 'efter den vanliga varianten');

  // Spellistan: BYTERANGE pekar på initsegmentet och på ett fragment per bild, på rätt tid
  const plUrl = new URL(attr(inf, 'URI'), P.url);
  assert.equal(plUrl.searchParams.get('t'), P.url.searchParams.get('t'), 'samma token som strömmen');
  const pl = await (await fetch(plUrl)).text();
  assert.match(pl, /#EXT-X-I-FRAMES-ONLY/);
  const map = /#EXT-X-MAP:URI="([^"]+)",BYTERANGE="(\d+)@(\d+)"/.exec(pl);
  assert.ok(map);
  const fileUrl = new URL(map[1], plUrl);
  const whole = Buffer.from(await (await fetch(fileUrl)).arrayBuffer());
  assert.equal(whole.length, idx.size);
  const init = whole.subarray(+map[3], +map[3] + +map[2]);
  assert.equal(init.toString('latin1', 4, 8), 'ftyp');
  assert.ok(init.includes('moov') && !init.includes('moof'), 'initsegmentet är ftyp+moov');
  const rows = [...pl.matchAll(/#EXTINF:([\d.]+),\n#EXT-X-BYTERANGE:(\d+)@(\d+)\n(\S+)/g)];
  assert.equal(rows.length, idx.entries.length);
  let at = 0, peak = 0;
  for (const [k, r] of rows.entries()) {
    const [, dur, len, off] = r.map(Number);
    assert.equal(new URL(r[4], plUrl).href, fileUrl.href);
    // Spelaren hämtar bilden med Range – samma byte som i filen
    const res = await fetch(fileUrl, { headers: { Range: `bytes=${off}-${off + len - 1}` } });
    assert.equal(res.status, 206);
    const frag = Buffer.from(await res.arrayBuffer());
    assert.ok(frag.equals(whole.subarray(off, off + len)));
    assert.equal(frag.toString('latin1', 4, 8), 'moof');
    const moofLen = frag.readUInt32BE(0);
    assert.equal(frag.toString('latin1', moofLen + 4, moofLen + 8), 'mdat');
    assert.equal(moofLen + frag.readUInt32BE(moofLen), len, 'moof + mdat fyller intervallet');
    if (k < 3 || k === rows.length - 1) {
      const f = path.join(ROOT, `if${k}.mp4`); fs.writeFileSync(f, Buffer.concat([init, frag]));
      const pk = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'packet=pts_time,flags', '-of', 'csv=p=0', f]).toString().trim().split('\n');
      assert.equal(pk.length, 1, 'en bild');
      assert.match(pk[0], /,K/, 'nyckelbild');
      assert.ok(Math.abs(parseFloat(pk[0]) - at) < 0.002, `bild ${k} vid ${pk[0]}, spellistan ${at}`);
      execFileSync('ffmpeg', ['-v', 'error', '-xerror', '-i', f, '-f', 'null', '-']);
    }
    peak = Math.max(peak, len * 8 / dur);
    at += dur;
  }
  assert.ok(Math.abs(at - it.duration) < 0.01, 'spellistan täcker filmen');
  assert.ok(idx.bw >= peak && idx.bw <= peak * 1.11 + 1, 'BANDWIDTH = högsta bildens bithastighet + 10 %');

  // Webbspelaren och andra appar (inte AVPlayer): ingen variant
  for (const q of ['c=mp4&v=h264&a=aac&force=hls', 'c=mp4&v=h264&a=aac&nhls=1&exo=1&force=hls']) {
    const o = await playback(q);
    assert.equal(o.url.searchParams.get('ifr'), null, q);
    assert.equal(iframeInf(o.master), null, q);
  }
  // Safari och iPhone-appen (nhls=1), omkodning och anpassningsbar kvalitet: också
  assert.ok(iframeInf((await playback('c=mp4&v=h264&a=aac&nhls=1&force=transcode&q=480')).master));
  // Avstängt: ingen variant, och spellistan finns inte
  process.env.IFRAME_PLAYLIST = '0';
  try {
    const o = await playback(APP + '&force=hls');
    assert.equal(iframeInf(o.master), null);
    assert.equal((await fetch(plUrl)).status, 404);
    assert.equal((await fetch(fileUrl)).status, 404);
  } finally { delete process.env.IFRAME_PLAYLIST; }
  // Utan behörighet: inget
  const bare = new URL(plUrl); bare.searchParams.delete('t');
  assert.equal((await fetch(bare)).status, 401);
});

t('fMP4- och HDR-mastrar: ingen I-frame-variant som standard, med IFRAME_PLAYLIST=alla (eller hdr)', async () => {
  const master = (extra) => {
    const q = new URLSearchParams({ mode: 'remux', q: 'orig', audio: '', am: 'copy', fmt: 'fmp4', ifr: '1', t: 'x', ...extra });
    let body = ''; const res = { headersSent: false, req: { headers: {} }, setHeader() {}, writeHead() { return res; }, end(b) { body = String(b ?? ''); } };
    st.serveMaster(res, it, q); return body;
  };
  const hdr = { tag: 'hvc1', vr: 'PQ' }, avc = { tag: 'avc1' };
  // H.264 i fMP4 (Apple-appen): AVPlayer snabbspolade bara till första bilden i provet på macOS
  assert.equal(iframeInf(master(avc)), null);
  assert.equal(iframeInf(master(hdr)), null);
  for (const v of ['alla', 'hdr']) {
    process.env.IFRAME_PLAYLIST = v;
    try { assert.ok(iframeInf(master(avc)), v); assert.ok(iframeInf(master(hdr)), v); } finally { delete process.env.IFRAME_PLAYLIST; }
  }
});

t('en trasig eller ändrad I-frame-fil listas inte, och nya förhandsbilder tar bort den', async () => {
  assert.ok(ifr.ready(it));
  fs.appendFileSync(ifr.file(it), 'x');
  assert.equal(ifr.ready(it), null, 'storleken stämmer inte längre');
  await ifr.generate(it);
  assert.ok(ifr.ready(it));
  await tp.generate(it);
  assert.equal(ifr.ready(it), null, 'nya ark: den gamla filen är borta');
  assert.equal(fs.existsSync(ifr.file(it)), false);
  // Ett fel antecknas: inget nytt försök direkt
  const info = path.join(path.dirname(ifr.file(it)), 'info.json');
  const good = fs.readFileSync(info, 'utf8');
  fs.writeFileSync(info, JSON.stringify({ ...JSON.parse(good), w: 241 }));
  assert.equal(ifr.ensure(it), true);
  await ifr.idle();
  assert.equal(ifr.ready(it), null);
  assert.equal(ifr.ensure(it), false, 'väntar ett dygn efter ett fel');
  fs.writeFileSync(info, good);
});
